/**
 * How a field shows its show/hide control. Only fields with `secureTextEntry` get one; the entered value is untouched,
 * only whether it is masked changes.
 */
export function passwordToggle(secure: boolean | undefined, visible: boolean) {
  if (!secure) return null;
  return {
    secureTextEntry: !visible,
    text: visible ? "Hide" : "Show",
    accessibilityLabel: visible ? "Hide password" : "Show password",
  };
}
