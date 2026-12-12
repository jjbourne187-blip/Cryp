import { Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useAuth } from "@/context/AuthContext";

export default function Index() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <View style={{
        flex: 1,
        backgroundColor: "#000",
        alignItems: "center",
        justifyContent: "center"
      }}>
        <ActivityIndicator color="#00FF41" size="large" />
      </View>
    );
  }

  return (
    <Redirect
      href={user ? "/(main)/chats" : "/(auth)/login"}
    />
  );
}
