import { requireOptionalNativeModule } from "expo";

type PhoneUsage = {
  /** Whether Usage access is on for MySleep in Android settings. */
  hasAccess(): boolean;
  openSettings(): void;
  /** Screen, lock and power events since a time in ms, as [time in ms, type] pairs. */
  events(since: number): Promise<[number, number][]>;
};

export default requireOptionalNativeModule<PhoneUsage>("PhoneUsage");
