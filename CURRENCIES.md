# Supported Currencies

This document lists all supported currencies in the LendMe platform with their transaction minimums and other details.

## Currency List

| Currency Code | Subunit | Description | Transaction Minimum | Symbol |
|---------------|---------|-------------|---------------------|---------|
| NGN | Kobo | Nigerian Naira | ₦ 50.00 | ₦ |
| USD | Cent | US Dollar | $ 2.00 | $ |
| GHS | Pesewa | Ghanaian Cedi | ₵ 0.10 | ₵ |
| ZAR | Cent | South African Rand | R 1.00 | R |
| KES | Cent | Kenyan Shilling | Ksh. 3.00 | Ksh. |
| XOF | - | West African CFA Franc | XOF 1.00 | XOF |

## API Endpoints

### Get Supported Currencies (Public)
```
GET /api/auth/currencies
```

**Response:**
```json
{
  "currencies": [
    {
      "code": "NGN",
      "subunit": "Kobo",
      "description": "Nigerian Naira",
      "transactionMinimum": 50.00,
      "symbol": "₦"
    }
    // ... other currencies
  ]
}
```

### Get Supported Currencies (Authenticated)
```
GET /api/users/currencies
```

**Response:** Same as above

## Validation Rules

- All currency amounts must meet the minimum transaction amount for the specified currency
- Currency codes are case-sensitive and must be exactly as shown above
- Default currency for new transactions is NGN (Nigerian Naira)

## Transaction Minimums

- **NGN**: ₦50.00 (50 Kobo)
- **USD**: $2.00 (200 Cents)
- **GHS**: ₵0.10 (10 Pesewa)
- **ZAR**: R1.00 (100 Cents)
- **KES**: Ksh.3.00 (300 Cents)
- **XOF**: XOF 1.00

## Implementation Notes

- Currency validation is enforced at the API level
- Transaction minimums are checked before processing deposits, loans, and withdrawals
- Error messages include the formatted minimum amount with currency symbol
- All currency-related operations use the centralized currency configuration

## Error Examples

When a transaction amount is below the minimum:

```json
{
  "error": "Amount must be at least ₦50.00 for NGN"
}
```

```json
{
  "error": "Amount must be at least $2.00 for USD"
}
```
