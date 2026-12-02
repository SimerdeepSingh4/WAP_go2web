import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeRecipientInputAudit } from "./recipient-input-audit.js";

const recipients = ["919876543210", "919876543210", "919876543211", "919876543212"];
const activity = { hasPasted: true, pasteCount: 1, wasModifiedAfterPaste: true, suspiciousOverwrite: false, finalTextLength: 51 };

test("stores one source per submitted row and accepts legacy positional flags", () => {
    const result = sanitizeRecipientInputAudit(JSON.stringify({ ...activity, recipientSources: "1324" }), recipients, "user");
    assert.equal(result.recipientSources, "1324");
    assert.ok(!Object.hasOwn(result, "numberFlags"));

    const numberFlags = [[1, 1], [3, 2]];
    const legacy = sanitizeRecipientInputAudit({ ...activity, numberFlags }, recipients, "user");
    assert.deepEqual(legacy.numberFlags, numberFlags);
});

test("rejects malformed source codes and pasted rows without a recorded paste", () => {
    for (const recipientSources of ["132", "13244", "13a4", "134\n", [1, 3, 2, 4]]) {
        assert.throws(() => sanitizeRecipientInputAudit({ ...activity, recipientSources }, recipients, "user"), { statusCode: 400 });
    }

    const imported = { ...activity, hasPasted: false, pasteCount: 0, wasModifiedAfterPaste: false, recipientSources: "1420" };
    assert.equal(sanitizeRecipientInputAudit(imported, recipients, "user").recipientSources, "1420");
    assert.throws(() => sanitizeRecipientInputAudit({ ...imported, recipientSources: "1320" }, recipients, "user"), { statusCode: 400 });
});
