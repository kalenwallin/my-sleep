import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useFonts } from "expo-font";
import { Ubuntu_400Regular } from "@expo-google-fonts/ubuntu/400Regular";
import { Ubuntu_500Medium } from "@expo-google-fonts/ubuntu/500Medium";
import { Ubuntu_700Bold } from "@expo-google-fonts/ubuntu/700Bold";
import { Provider } from "../Screen";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
export default function Root() {
  const [loaded, error] = useFonts({ Ubuntu_400Regular, Ubuntu_500Medium, Ubuntu_700Bold });
  if (!loaded && !error) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Provider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerShown: false,
            animation: "none",
            contentStyle: { backgroundColor: "#07142b" },
          }}
        />
      </Provider>
    </GestureHandlerRootView>
  );
}
