/**
 * Android hardware Back for in-screen state (an open conversation, an open Vibe). Registered only while the screen
 * is focused, so a tab kept mounted in the background can never handle Back for the tab you are looking at
 * (Round 5.1: an inactive Chat tab closed its conversation when Back was pressed on another tab). Return true when
 * the press was handled; false lets the navigator go back as usual.
 */
import { useFocusEffect } from "expo-router";
import { BackHandler } from "react-native";

export function useHardwareBack(handler: () => boolean): void {
  useFocusEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", handler);
    return () => sub.remove();
  });
}
