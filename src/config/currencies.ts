export interface CurrencyConfig {
    code: string;
    subunit: string;
    description: string;
    transactionMinimum: number;
    symbol: string;
}

export const SUPPORTED_CURRENCIES: CurrencyConfig[] = [
    {
        code: "NGN",
        subunit: "Kobo",
        description: "Nigerian Naira",
        transactionMinimum: 50.00,
        symbol: "₦"
    },
    {
        code: "USD",
        subunit: "Cent",
        description: "US Dollar",
        transactionMinimum: 2.00,
        symbol: "$"
    },
    {
        code: "GHS",
        subunit: "Pesewa",
        description: "Ghanaian Cedi",
        transactionMinimum: 0.10,
        symbol: "₵"
    },
    {
        code: "ZAR",
        subunit: "Cent",
        description: "South African Rand",
        transactionMinimum: 1.00,
        symbol: "R"
    },
    {
        code: "KES",
        subunit: "Cent",
        description: "Kenyan Shilling",
        transactionMinimum: 3.00,
        symbol: "Ksh."
    },
    {
        code: "XOF",
        subunit: "-",
        description: "West African CFA Franc",
        transactionMinimum: 1.00,
        symbol: "XOF"
    }
];

export const CURRENCY_CODES = SUPPORTED_CURRENCIES.map(c => c.code);

export function getCurrencyConfig(code: string): CurrencyConfig | undefined {
    return SUPPORTED_CURRENCIES.find(c => c.code === code);
}

export function validateCurrencyAmount(currency: string, amount: number): boolean {
    const config = getCurrencyConfig(currency);
    if (!config) return false;
    return amount >= config.transactionMinimum;
}

export function getCurrencySymbol(code: string): string {
    const config = getCurrencyConfig(code);
    return config?.symbol || code;
}

export function formatCurrencyAmount(currency: string, amount: number): string {
    const config = getCurrencyConfig(currency);
    if (!config) return `${amount}`;
    return `${config.symbol}${amount.toFixed(2)}`;
}

export function getTransactionMinimumFormatted(currency: string): string {
    const config = getCurrencyConfig(currency);
    if (!config) return "Invalid currency";
    return `${config.symbol}${config.transactionMinimum}`;
}

export function isSupportedCurrency(code: string): boolean {
    return CURRENCY_CODES.includes(code);
}