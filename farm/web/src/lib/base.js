// The path this app is served under, without a slash at the end: '' at the root of an address.
import { resolve } from '$app/paths';

export const base = resolve('/').replace(/\/$/, '');
