export function validateAccountActionFields(fields, values) {
  const invalid = {};
  for (const field of fields) {
    const value = String(values[field.key] ?? "");
    if (field.required && !value.trim()) invalid[field.key] = `${field.label} is required.`;
    else if (value && field.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) invalid[field.key] = "Enter a valid email address.";
    else if (field.type === "number" && value && (!Number.isFinite(Number(value)) || (field.min != null && Number(value) < field.min))) invalid[field.key] = `Enter a number of at least ${field.min ?? 0}.`;
    else if (field.type === "number" && field.step === 1 && value && (value.includes(".") || !Number.isInteger(Number(value)))) invalid[field.key] = `${field.label} cannot have decimal values. Enter a whole number.`;
    else if (field.type === "tel" && value && !/^\+?\d{7,15}$/.test(value.trim().replace(/[\s().-]/g, ""))) invalid[field.key] = "Enter a phone number with 7 to 15 digits, including country code.";
    else if (field.maxLength && value.length > field.maxLength) invalid[field.key] = `Use at most ${field.maxLength} characters.`;
  }
  return invalid;
}

export function isUsernameTakenError(error) {
  return error?.response?.data?.code === "USERNAME_TAKEN";
}
