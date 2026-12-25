import assert from 'node:assert/strict';
import { test } from 'node:test';
import { timestamp } from './scan-name.ts';

test('names a scan after the local time, sortable and without colons', () => {
    assert.equal(timestamp(new Date(2026, 0, 5, 9, 7, 3)), '2026-01-05 09-07-03');
});
