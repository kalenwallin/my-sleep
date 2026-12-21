import { randomBytes, randomInt } from "node:crypto";
import { homedir } from "node:os";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
  existsSync,
  rmSync,
  watch,
  type FSWatcher,
} from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import { execFile, execFileSync } from "node:child_process";
import type { Plugin } from "vite";
import {
  cleanSettings,
  day,
  mergeSettings,
  normalize,
  merge,
  parse,
  tag,
  type Night,
  type Segment,
} from "../mobile/src/sleep";
import { readArchive } from "./archive";
import { PadJob } from "./pad";
const redirect_uri = "http://localhost:3014/withings/callback";
const downloads = homedir() + "/Downloads";
// Withings names "Save my data" archives data_<initials>_<unix time>.zip.
const archiveName = /^data_[A-Za-z0-9]+_\d+\.zip$/;
const blocked = "MySleep can't read Downloads on this Mac. Choose the archive below instead.";
const waiting =
  "Waiting for access to Downloads. Answer the macOS prompt, or choose the archive below.";
type Imports = {
  seen: Record<string, string>;
  last?: { file: string; nights: number; at: number };
  problem?: string;
};
type Account = {
  client_id: string;
  client_secret: string;
  access_token: string;
  refresh_token: string;
  expires: number;
  /** Phone token from builds before the "phone" file. */
  phone?: string;
};
const dir = homedir() + "/.config/mysleep";
const tailnetPort = "--https=8454";
const phoneService = "http://127.0.0.1:3015";
/**
 * Background Serve config outlives this process, so a dev server that dies hard can't
 * leave a stray foreground `tailscale serve` holding the port. The next start overwrites it.
 */
function startServe() {
  return new Promise<void>((resolve, reject) =>
    execFile(
      "tailscale",
      ["serve", "--bg", tailnetPort, phoneService],
      { timeout: 15000 },
      (error, stdout, stderr) => {
        if (!error) return resolve();
        const output = `${stderr}\n${stdout}`
          .replace(/^\d{4}\/\d\d\/\d\d [\d:]{8} /gm, "")
          .replace(/^try `tailscale.*$/gm, "")
          .replace(/\s+/g, " ")
          .trim();
        reject(
          Error(
            "code" in error && error.code === "ENOENT"
              ? "Could not find the tailscale command. Install the Tailscale CLI and try again."
              : /listener already exists/.test(output)
                ? "Another tailscale serve process holds port 8454. Stop it (see tailscale serve status) and try again."
                : `Could not start Tailscale Serve on port 8454: ${output || error.message}`,
          ),
        );
      },
    ),
  );
}
function read<T>(name: string, fallback: T): T {
  return existsSync(dir + "/" + name)
    ? JSON.parse(readFileSync(dir + "/" + name, "utf8"))
    : fallback;
}
function write(name: string, data: unknown) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = dir + "/" + name;
  writeFileSync(path + ".tmp", JSON.stringify(data), { mode: 0o600 });
  renameSync(path + ".tmp", path);
}
/** A request body as text. Throws past `limit` characters. */
async function text(req: IncomingMessage, limit: number) {
  let out = "";
  for await (const chunk of req) {
    out += chunk;
    if (out.length > limit) throw Error("This request is too large.");
  }
  return out;
}
/** JSON with object keys sorted, so equal nights compare equal whatever order merge built. */
const canonical = (v: unknown) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
async function post(path: string, params: Record<string, string>, token?: string) {
  const res = await fetch("https://wbsapi.withings.net/v2/" + path, {
    method: "POST",
    body: new URLSearchParams(params),
    headers: token ? { Authorization: "Bearer " + token } : {},
    signal: AbortSignal.timeout(25000),
  });
  const value = await res.json();
  if (!res.ok || value.status !== 0)
    throw Error(
      "Withings error " + (value.status ?? res.status) + ". Check permissions or reconnect.",
    );
  return value.body;
}
async function authorize(
  keys: Pick<Account, "client_id" | "client_secret">,
  grant: Record<string, string>,
) {
  const body = await post("oauth2", {
    action: "requesttoken",
    client_id: keys.client_id,
    client_secret: keys.client_secret,
    ...grant,
  });
  if (!body.access_token || !body.refresh_token) throw Error("Withings did not return tokens.");
  const account = {
    ...keys,
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    expires: Date.now() + body.expires_in * 1000,
  };
  write("account", account);
  return account;
}
export async function download(
  token: string,
  previous: Night[],
  now = Math.floor(Date.now() / 1000),
) {
  const segments: Segment[] = [];
  // Query consecutive, non-overlapping windows. Withings caps Get at 24 hours.
  const start = Math.max(now - 32 * day, (previous[0]?.start ?? 0) - day);
  for (let end = now; end > start; end -= day) {
    const args = {
      action: "get",
      startdate: String(Math.max(start, end - day)),
      enddate: String(end),
    };
    let body;
    try {
      body = await post("sleep", { ...args, data_fields: "hr,rr,snoring,mvt_score" }, token);
    } catch (e) {
      if (!String(e).match(/error (247|293|401|403|503)\./)) throw e;
      body = await post("sleep", { ...args, data_fields: "hr,rr,snoring" }, token);
    }
    segments.push(...(body.series ?? []));
  }
  return merge([...previous, ...tag(normalize(segments), "Withings")]);
}
export function bridge(): Plugin {
  return {
    name: "mysleep-local",
    apply: "serve",
    configureServer(server) {
      let account = read<Account | null>("account", null);
      let pending:
        | { client_id: string; client_secret: string; state: string; until: number }
        | undefined;
      let syncing: Promise<Night[]> | undefined;
      let phone = read<{ token?: string }>("phone", {}).token ?? account?.phone;
      const mat = read<{ token?: string; last?: number }>("mat-upload", {});
      let matToken = mat.token,
        matLast = mat.last;
      let matCode = "",
        matUntil = 0,
        matTries = 0;
      let pairing = "",
        until = 0,
        tries = 0,
        enabling: Promise<void> | undefined,
        served = false,
        watcher: FSWatcher | undefined,
        timer: ReturnType<typeof setTimeout> | undefined,
        scanning: Promise<void> | undefined,
        closed = false;
      const cached = () => read<Night[]>("nights", []);
      /** Merge another device's goal, edits and approvals into the Mac's copy. */
      function share(incoming?: unknown) {
        const stored = cleanSettings(read("settings", {}));
        if (incoming === undefined) return stored;
        const next = mergeSettings(stored, cleanSettings(incoming));
        if (canonical(next) !== canonical(stored)) write("settings", next);
        return next;
      }
      /**
       * Merge nights sent from the phone or the website. Only nights that changed count as an
       * import, so a phone resending its last two days of Health Connect isn't announced.
       */
      function receive(found: Night[], file: string) {
        const before = cached(),
          after = merge([...before, ...found]),
          old = new Set(before.map(canonical)),
          changed = after.filter((n) => !old.has(canonical(n))).length;
        if (!changed) return;
        write("nights", after);
        const imports = read<Imports>("imports", { seen: {} });
        write("imports", { ...imports, last: { file, nights: changed, at: Date.now() } });
      }
      function keep(
        found: Night[],
        file: string,
        imports = read<Imports>("imports", { seen: {} }),
      ) {
        write("nights", merge([...cached(), ...found]));
        const last = { file, nights: merge(found).length, at: Date.now() };
        write("imports", { ...imports, last });
      }
      // Import new Withings archives from Downloads. Reads are async, so a pending macOS
      // privacy prompt can't stall the server. The cache update at the end is synchronous.
      async function importDownloads() {
        let names: string[];
        try {
          names = (await readdir(downloads)).filter((n) => archiveName.test(n)).sort();
        } catch {
          const imports = read<Imports>("imports", { seen: {} });
          if (imports.problem !== blocked) write("imports", { ...imports, problem: blocked });
          return;
        }
        follow();
        const before = read<Imports>("imports", { seen: {} }).seen,
          seen: Record<string, string> = {};
        let found: Night[] = [],
          file = "",
          problem: string | undefined;
        for (const name of names) {
          try {
            const path = downloads + "/" + name,
              info = await stat(path),
              stamp = info.size + ":" + info.mtimeMs;
            if (before[name] === stamp) continue;
            seen[name] = stamp;
            // Browsers create an empty placeholder until the download finishes.
            if (!info.size) continue;
            found = [...found, ...readArchive(await readFile(path))];
            file = name;
          } catch (e) {
            problem = name + ": " + (e instanceof Error ? e.message : "Import failed");
          }
        }
        const imports = read<Imports>("imports", { seen: {} });
        if (!Object.keys(seen).length && imports.problem !== blocked) return;
        const next = { ...imports, seen: { ...imports.seen, ...seen }, problem };
        if (file) keep(found, file, next);
        else write("imports", next);
      }
      function scan() {
        return (scanning ??= importDownloads()
          .catch(() => {})
          .finally(() => {
            scanning = undefined;
          }));
      }
      /** Waits briefly for the scan. False while macOS is still asking for folder access. */
      function scanned() {
        return Promise.race([
          scan().then(() => true),
          new Promise<boolean>((r) => setTimeout(r, 2000, false)),
        ]);
      }
      function follow() {
        if (watcher || closed) return;
        try {
          // Browsers write a temporary name first, so react to any data_* change.
          watcher = watch(downloads, (_, name) => {
            if (name && !String(name).startsWith("data_")) return;
            clearTimeout(timer);
            timer = setTimeout(() => void scan(), 1500);
          });
          watcher.on("error", () => {
            watcher?.close();
            watcher = undefined;
          });
        } catch {
          // The next scan retries.
        }
      }
      async function sync() {
        await scanned();
        if (!account) return cached();
        if (account.expires < Date.now() + 60000)
          account = await authorize(account, {
            grant_type: "refresh_token",
            refresh_token: account.refresh_token,
          });
        const result = await download(account.access_token, cached());
        // An archive may have been imported while downloading.
        const nights = merge([...cached(), ...result]);
        write("nights", nights);
        return nights;
      }
      function load() {
        return (syncing ??= sync().finally(() => {
          syncing = undefined;
        }));
      }
      const padJob = new PadJob();
      function startPad() {
        const current = padJob.status();
        return current.status === "running" ? current : padJob.start();
      }
      const service = createServer(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const auth = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
        if (req.method === "POST" && auth && req.url === "/mat-pair") {
          if (!matCode || Date.now() > matUntil || ++matTries > 6 || auth !== matCode) {
            res.writeHead(403).end();
            return;
          }
          matCode = "";
          try {
            const token = randomBytes(32).toString("hex");
            write("mat-upload", { token });
            matToken = token;
            matLast = undefined;
            res
              .writeHead(200, { "Content-Type": "application/json" })
              .end(JSON.stringify({ token }));
          } catch {
            res.writeHead(500).end();
          }
          return;
        }
        const history = req.url === "/mat-history";
        if (history || req.url === "/mat-upload") {
          if (req.method !== "POST" || !auth || auth !== matToken) {
            res.writeHead(403).end();
            return;
          }
          try {
            const { series } = JSON.parse(await text(req, 4 * 1024 * 1024));
            if (!Array.isArray(series) || series.length > 12000 || auth !== matToken)
              throw Error("Invalid upload");
            const now = Date.now() / 1000;
            // A history batch starts at any date but covers at most four days of sessions.
            const first = series[0]?.startdate;
            let end = history ? 1 : now - 8 * day;
            for (const row of series) {
              if (
                !Number.isSafeInteger(row.startdate) ||
                !Number.isSafeInteger(row.enddate) ||
                row.startdate < end ||
                (history && row.enddate - first > 4 * day) ||
                ![0, 1, 2, 3].includes(row.state) ||
                row.enddate - row.startdate < 30 ||
                row.enddate > now + 300
              )
                throw Error("Invalid interval");
              end = row.enddate;
            }
            const nights = tag(normalize(series), "Withings Android");
            receive(nights, "Withings Android");
            matLast = Date.now();
            write("mat-upload", { token: matToken, last: matLast });
            res
              .writeHead(200, { "Content-Type": "application/json" })
              .end(JSON.stringify({ nights: nights.length }));
          } catch {
            res.writeHead(422).end();
          }
          return;
        }
        if (
          !["/sleep", "/pad-sync", "/pad-status", "/pad-cancel", "/pad-nights"].includes(
            req.url ?? "",
          ) ||
          req.method !== "POST" ||
          !auth
        ) {
          res.writeHead(403).end();
          return;
        }
        let token;
        if (auth !== phone) {
          if (
            (req.url !== "/sleep" && req.url !== "/pad-sync") ||
            Date.now() > until ||
            ++tries > 6 ||
            auth !== pairing
          ) {
            res.writeHead(403).end();
            return;
          }
          pairing = "";
          token = phone = randomBytes(32).toString("hex");
          write("phone", { token });
        }
        try {
          if (req.url === "/pad-sync") {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ...startPad(), token }));
            return;
          }
          if (req.url === "/pad-status") {
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify(padJob.status()));
            return;
          }
          if (req.url === "/pad-cancel") {
            const cancelled = padJob.cancel();
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ ...padJob.status(), cancelled }));
            return;
          }
          // Phones send nights the Mac may lack, from Health Connect or a file, and their
          // settings. Older builds send nothing. One bad night must not stall every sync.
          const sent = JSON.parse((await text(req, 2 ** 27)) || "{}");
          const found = (Array.isArray(sent.nights) ? sent.nights : []).flatMap((n: unknown) => {
            try {
              return parse([n]);
            } catch {
              return [];
            }
          });
          receive(found, "Your phone");
          const settings = share(sent.settings);
          const nights = req.url === "/pad-nights" ? cached() : await load();
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ nights, settings, token }));
        } catch {
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Could not complete the request on your Mac." }));
        }
      });
      function listen() {
        return new Promise<void>((resolve, reject) => {
          if (service.listening) return resolve();
          const fail = (e: NodeJS.ErrnoException) =>
            reject(
              e.code === "EADDRINUSE"
                ? Error("Port 3015 is in use. Close the other MySleep server and try again.")
                : e,
            );
          service.once("error", fail).listen(3015, "127.0.0.1", () => {
            service.off("error", fail);
            resolve();
          });
        });
      }
      function enable() {
        return (enabling ??= listen()
          .then(startServe)
          .then(() => {
            served = true;
          })
          .catch((e) => {
            enabling = undefined;
            throw e;
          }));
      }
      // Synchronous so it also runs from process "exit", and so a Vite restart turns the
      // old config off before the new server turns it back on.
      function disable() {
        enabling = undefined;
        if (!served) return;
        served = false;
        try {
          execFileSync("tailscale", ["serve", tailnetPort, "off"], {
            stdio: "ignore",
            timeout: 5000,
          });
        } catch {
          // Already off.
        }
      }
      service.on("error", () => {});
      process.on("exit", disable);
      // Vite runs a restarted config before closing the old server, so wait for the
      // dev server to listen before taking port 3015 and the Serve config.
      server.httpServer?.once("listening", () => {
        if ((phone || matToken) && !closed)
          enable().catch((e: Error) =>
            server.config.logger.warn(`MySleep phone access: ${e.message}`, { timestamp: true }),
          );
      });
      void scan();
      server.httpServer?.on("close", () => {
        closed = true;
        process.off("exit", disable);
        disable();
        padJob.close();
        service.close();
        watcher?.close();
        clearTimeout(timer);
      });
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        if (!url.pathname.startsWith("/withings/")) return next();
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        const send = (data: unknown, status = 200) => {
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(JSON.stringify(data));
        };
        if (!["localhost:3014", "127.0.0.1:3014"].includes(req.headers.host ?? ""))
          return send({}, 403);
        if (url.pathname === "/withings/callback") {
          const code = url.searchParams.get("code");
          if (
            !pending ||
            pending.until < Date.now() ||
            url.searchParams.get("state") !== pending.state ||
            !code
          )
            return send(
              { error: "Authorization expired or denied. Return to MySleep and retry." },
              400,
            );
          const { client_id, client_secret } = pending;
          pending = undefined;
          try {
            account = await authorize(
              { client_id, client_secret },
              { grant_type: "authorization_code", code, redirect_uri },
            );
            res.writeHead(303, { Location: "/?sync=1" }).end();
          } catch {
            send({ error: "Authorization failed. Check app credentials and try again." }, 400);
          }
          return;
        }
        if (
          req.method !== "POST" ||
          req.headers.origin !== "http://" + req.headers.host ||
          req.headers["x-mysleep"] !== "1"
        )
          return send({}, 403);
        try {
          switch (url.pathname) {
            case "/withings/status": {
              const ready = await scanned();
              const { last, problem } = read<Imports>("imports", { seen: {} });
              return send({
                connected: !!account,
                paired: !!phone,
                matPaired: !!matToken,
                matLast,
                nights: cached().length,
                last,
                problem: ready ? problem : waiting,
              });
            }
            case "/withings/nights":
              await scanned();
              return send(cached());
            case "/withings/settings":
              return send(share(JSON.parse(await text(req, 2 ** 22))));
            case "/withings/merge":
              receive(
                parse(JSON.parse(await text(req, 2 ** 27))),
                (url.searchParams.get("name") || "Uploaded file").slice(0, 120),
              );
              return send(cached());
            case "/withings/import": {
              const chunks: Buffer[] = [];
              let size = 0;
              for await (const chunk of req) {
                size += chunk.length;
                if (size > 2 ** 27) return send({ error: "This archive is over 128 MB." }, 413);
                chunks.push(chunk);
              }
              keep(
                readArchive(Buffer.concat(chunks)),
                (url.searchParams.get("name") || "Uploaded archive").slice(0, 120),
              );
              return send(cached());
            }
            case "/withings/local-import": {
              let text = "";
              for await (const chunk of req) {
                text += chunk;
                if (text.length > 2 ** 27)
                  return send({ error: "This import is over 128 MB." }, 413);
              }
              keep(tag(parse(JSON.parse(text)), "Sleep Pad"), "Sleep Pad Bluetooth");
              return send(cached());
            }
            case "/withings/pad-sync":
              return send(startPad());
            case "/withings/pad-status":
              return send(padJob.status());
            case "/withings/pad-cancel": {
              const cancelled = padJob.cancel();
              return send({ ...padJob.status(), cancelled });
            }
            case "/withings/connect": {
              if (account) return send({ error: "Disconnect your existing account first." }, 400);
              let text = "";
              for await (const chunk of req) {
                text += chunk;
                if (text.length > 4096) return send({}, 413);
              }
              const { client_id, client_secret } = JSON.parse(text);
              if (!client_id || !client_secret)
                return send({ error: "Enter your Withings app credentials." }, 400);
              const state = randomBytes(32).toString("hex");
              pending = { client_id, client_secret, state, until: Date.now() + 600000 };
              return send({
                url:
                  "https://account.withings.com/oauth2_user/authorize2?" +
                  new URLSearchParams({
                    client_id,
                    redirect_uri,
                    state,
                    scope: "user.activity",
                    response_type: "code",
                  }),
              });
            }
            case "/withings/sync":
              return send(await load());
            case "/withings/mat-unpair":
              rmSync(dir + "/mat-upload", { force: true });
              matToken = undefined;
              matLast = undefined;
              matCode = "";
              return send({});
            case "/withings/mat-pair":
              await enable();
              matCode = String(randomInt(10000000, 100000000));
              matTries = 0;
              matUntil = Date.now() + 300000;
              return send({ code: matCode });
            case "/withings/pair":
              if (!account && !cached().length)
                throw Error("Import a Withings archive or connect Withings first.");
              await enable();
              pairing = String(randomInt(10000000, 100000000));
              tries = 0;
              until = Date.now() + 300000;
              return send({ code: pairing });
            case "/withings/disconnect":
              if (syncing) throw Error("Wait for sync to finish.");
              pending = undefined;
              account = null;
              matToken = undefined;
              matLast = undefined;
              matCode = "";
              phone = undefined;
              pairing = "";
              disable();
              service.close();
              for (const f of ["account", "nights", "phone", "settings", "mat-upload"])
                rmSync(dir + "/" + f, { force: true });
              // Keep the seen list so archives already in Downloads stay cleared.
              write("imports", { seen: read<Imports>("imports", { seen: {} }).seen });
              return send({});
            default:
              return send({}, 404);
          }
        } catch (e) {
          send({ error: e instanceof Error ? e.message : "Sync failed" }, 400);
        }
      });
    },
  };
}
