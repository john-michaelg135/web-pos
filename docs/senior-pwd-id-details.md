# Senior Citizen and PWD ID details (issue #168)

A Senior/PWD sale records these details from the customer's ID, entered in the Senior/PWD Details form
(`components/module-pos/PwdFormModal.tsx`):

| Detail | Required | Notes |
| --- | --- | --- |
| ID type | Yes | Senior Citizen ID or PWD ID. |
| OSCA / PWD ID number | Yes | The number issued by the Office for Senior Citizens Affairs (OSCA), the PDAO or the NCDA. It must have 4–30 letters, digits, hyphens or spaces (the storefront's rule). |
| Full name, as printed on the ID | Last and first name, yes. Middle initial, no. | Saved in the ID's own order: `Last Name, First Name M.` (for example `Dela Cruz, Juan R.`). Names may hold letters, spaces, dots, hyphens and apostrophes, up to 50 characters each. |
| Verification link | No | Read from the ID's QR code. See below. |

The form no longer asks for an address. Older orders still show the address they were saved with.

## Scanning the ID's QR code

The QR codes on Senior Citizen and PWD IDs differ by issuer. Some hold a **verification link** and others hold
only the **ID number**. **Scan with camera** or **Upload QR image** (JPG, PNG or WebP, up to 10 MB), for either ID
type, fills whichever the code holds:

- **A link** goes to the verification link field (see below). It is recognized when it is:
  - the whole code, with `https://` or `http://`
  - written without it (`www.…` or `site.gov.ph/…`), and saved with `https://`
  - the only link among other text
- **An ID number** goes to the ID number field. It is recognized when it is:
  - the value of a single line labelled as an ID (`PWD ID NO: …`, `OSCA ID No. …`, `ID #: …`, `IDNO …`)
  - the whole code, on one line, where every part is a number or a short code in capitals (`13-7600-000-0000123`,
    `OSCA 2024 0001`)
  - for a PWD ID, the only national PWD number anywhere in the text

  The value must still pass the ID-number rule: 4–30 letters, digits, hyphens or spaces, with at least one digit.
  A 16-digit PWD number is dashed as RR-PPMM-BBB-NNNNNNN, and a Senior ID number is kept exactly as scanned. Names
  and sentences are never taken for an ID number. The cashier still checks it against the physical ID.
- **Anything else** (names, JSON, `javascript:` and other schemes, or two different links or numbers) is refused,
  and nothing changes. The message shows what the code says, shortened to one line, so the cashier can type the
  details. It is shown on screen only, never logged or sent.

If the field already holds a different value, the form asks first: **Replace** or **Keep current**. The same ID
number written differently (spaces, hyphens, case) needs no review. Nothing else in the form changes.

## The verification link

Reading a person's details from an ID's QR code would need integration with the issuing government systems, so
the POS doesn't autofill names. When an ID's QR code holds a web link to the issuer's verification page, the form
saves it with the sale in the optional `Orders.SeniorPwdVerificationUrl` field in api-pos.

- Only an absolute `https://` or `http://` link with a host is accepted, with no user name, password or spaces and
  at most 2,048 characters. api-pos checks the same rules again. Other schemes, such as `javascript:`, are refused.
- The form shows the link as plain text and never opens or fetches it. In Order Management the link can be opened by
  clicking it. It opens in a new tab with no referrer.
- If a link is already saved, scanning a different one asks whether to replace it. Changing the ID type clears the
  ID number and the link. **Remove** clears the link.
- Reading the QR code doesn't verify the ID. The cashier still checks the physical ID before applying the discount.

## Decoding, privacy and browser support

- Decoding uses [`zxing-wasm`](https://github.com/Sec-ant/zxing-wasm) in the browser. Images and camera frames are
  never uploaded, stored or logged. Only the accepted link is kept, in the form, and then with the sale.
- web-pos serves the decoder's `.wasm` file itself from `/vendor/zxing/zxing_reader.wasm`.
  `scripts/copy-zxing-wasm.mjs` copies it there from `node_modules` before `npm run dev` and `npm run build`.
- The camera needs a secure context (https or localhost) and starts only when the cashier asks for it.
  **Switch camera** appears when there is more than one camera. The camera stops when a link is read, when the scan is
  cancelled, when the ID type changes, when the modal closes, and when the form unmounts.
