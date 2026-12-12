export function getContactDescription(customFields) {
    const fields = customFields instanceof Map ? customFields.entries() : Object.entries(customFields || {});
    for (const [key, value] of fields) {
        if (key.trim().toLowerCase() === "description" && value) return value;
    }
    return "";
}
