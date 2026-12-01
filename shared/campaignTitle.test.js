import test from "node:test";
import assert from "node:assert/strict";
import { extractCampaignTitleNumber, formatDefaultCampaignTitle } from "./campaignTitle.js";

test("formatDefaultCampaignTitle formats creator username and zero-padded sequence number", () => {
    assert.equal(formatDefaultCampaignTitle("ABCD", 1), "ABCD01");
    assert.equal(formatDefaultCampaignTitle("ABCD", 4), "ABCD04");
    assert.equal(formatDefaultCampaignTitle("  ResellerOne  ", 9), "ResellerOne09");
    assert.equal(formatDefaultCampaignTitle("ABCD", 10), "ABCD10");
    assert.equal(formatDefaultCampaignTitle("ABCD", 105), "ABCD105");
    assert.equal(formatDefaultCampaignTitle("", 4), "Campaign04");
});

test("extractCampaignTitleNumber reads trailing sequence numbers matching creator username", () => {
    assert.equal(extractCampaignTitleNumber("ABCD", "ABCD04"), 4);
    assert.equal(extractCampaignTitleNumber("ABCD", "abcd12"), 12);
    assert.equal(extractCampaignTitleNumber("user.one", "user.one07"), 7);
    assert.equal(extractCampaignTitleNumber("ABCD", "ABCD Offer 04"), 0);
    assert.equal(extractCampaignTitleNumber("ABCD", "Other04"), 0);
});
