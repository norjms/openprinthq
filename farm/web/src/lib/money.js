// The sign in front of a price. SPDX-License-Identifier: AGPL-3.0-or-later
const SIGNS = { USD: '$', EUR: '€', GBP: '£', CAD: '$', AUD: '$', NZD: '$', JPY: '¥', CNY: '¥', CHF: 'CHF ', SEK: 'kr ', NOK: 'kr ', DKK: 'kr ', PLN: 'zł ', INR: '₹', ZAR: 'R ', BRL: 'R$ ', MXN: '$' };
export const moneySign = (code) => SIGNS[code || 'USD'] || code + ' ';
