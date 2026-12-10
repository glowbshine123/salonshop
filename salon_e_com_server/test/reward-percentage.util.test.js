import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeRewardPercentage, resolveRewardPercentage } from '../src/v1/utils/reward.util.js';

test('blank product reward % falls back to the default instead of 0%', () => {
    for (const blank of [null, undefined, '', '  ', 'null', 'undefined']) {
        assert.equal(resolveRewardPercentage(blank, 10), 10, `value: ${JSON.stringify(blank)}`);
    }
});

test('explicit product reward % is kept, including 0', () => {
    assert.equal(resolveRewardPercentage(0, 10), 0);
    assert.equal(resolveRewardPercentage('0', 10), 0);
    assert.equal(resolveRewardPercentage(5, 10), 5);
    assert.equal(resolveRewardPercentage('12.5', 10), 12.5);
});

test('invalid reward % values are treated as blank', () => {
    assert.equal(normalizeRewardPercentage('abc'), undefined);
    assert.equal(normalizeRewardPercentage(-1), undefined);
    assert.equal(normalizeRewardPercentage(101), undefined);
});
