# Webhooks Module

Receives payout results from [Bachs](https://docs.bachs.io) and records them on the matching
salary payment.

## Endpoint

**POST** `/api/v1/webhooks/bachs`

Public, and protected by signature. `app.ts` keeps the raw request body for everything under
`/api/v1/webhooks`, because the signature covers the exact bytes Bachs sent.

## Signature

Bachs signs each delivery with the endpoint's signing secret (`BACHS_WEBHOOK_SECRET`):

```
X-Bachs-Signature-V2: t=<unix seconds>,v1=<hex>[,v1=<hex>]
```

`v1` is `HMAC-SHA256(secret, "<t>." + raw body)`. A delivery is accepted when one of its
`v1` values matches and the timestamp is within five minutes. Several `v1` values appear
while a secret is being rotated. The older `X-Bachs-Timestamp` and `X-Bachs-Signature`
headers are accepted too.

## Events

| Event           | Effect on the payment                                                        |
| --------------- | ---------------------------------------------------------------------------- |
| `payout.paid`   | `status: success`, `fundsLocation: bank`, employee's `last_paid_on` is set.  |
| `payout.failed` | `status: failed`, `fundsLocation: employee_balance`, reason stored.          |
| anything else   | Ignored.                                                                     |

The payment is found by the payout `reference` in the event. Only a payment that is still
pending on that reference changes, so a duplicate delivery, a late event for an earlier
attempt, or a payout this app did not make changes nothing.

## Responses

| Status | When                                                                 |
| ------ | -------------------------------------------------------------------- |
| `200`  | Verified. `data.outcome` is `success`, `failed`, `no_pending_payment` or `ignored`. |
| `400`  | Signature missing, wrong or too old, or the body is not an event.    |
| `503`  | `BACHS_WEBHOOK_SECRET` is not set.                                   |
| `500`  | The event was verified but could not be saved.                       |

Bachs retries deliveries that answer `5xx` and stops on `4xx`.

## Setting the endpoint up at Bachs

Create the endpoint in the Bachs dashboard for the account whose API key the app uses:

- URL: `https://api.cmho.xyz/api/v1/webhooks/bachs`
- Events: `payout.paid`, `payout.failed`
- **Event source: `connect` or `all`.** Payouts happen on the employees' connected accounts.
  With the default (`account`) the platform receives nothing about them.

Sandbox and live endpoints are separate, each with its own signing secret.

## If a webhook never arrives

Nothing is lost. Every five minutes, and on **POST** `/api/v1/transfers/reconcile`, the app
asks Bachs for the status of each pending payout and applies the same change the webhook
would have.

## Testing locally

```bash
bachs listen --forward-to localhost:3001/api/v1/webhooks/bachs
```

Put the signing secret it prints in `BACHS_WEBHOOK_SECRET`, start the API, then in another
terminal:

```bash
bachs trigger payout.paid
```

The CLI forwards events of the account it is logged in to. To receive real payout events for
your test payments, it has to be logged in to the same account as `BACHS_API_KEY`, with a key
that has the `webhooks:write` scope.
