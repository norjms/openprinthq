// How many jobs the Print queue page lists, for the number beside it in the sidebar. The page and the sidebar's own
// reading both set it, so the two always say the same.
// SPDX-License-Identifier: AGPL-3.0-or-later
import { writable } from 'svelte/store';

export const queueCount = writable(null);
