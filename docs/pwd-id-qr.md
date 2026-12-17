# PWD ID QR scanning (issue #168)

The Senior/PWD Details form (`components/module-pos/PwdFormModal.tsx`) can fill its fields from the QR code on a
PWD ID, by camera or from an uploaded photo. Scanning only fills the form. It does not verify the ID, apply the
discount or proceed: the cashier still checks the physical ID, reviews every value and presses **Proceed**.

## Status of the payload formats: provisional

Philippine PWD IDs are issued by LGUs (through the city or municipal PDAO). No single QR payload format is
published for all of them, and many cards carry a QR that holds only a link or a reference number. **The issuing
authorities and the formats to support still need to be confirmed with the stakeholders, using sanitized
sample cards.** Until then the parser reads only the formats below, which are structured and labelled. It
never guesses what unlabelled text means. To support another format, add it to
`components/module-pos/pwdQr.ts` and add a synthetic fixture for it to `tests/pwd-qr-scan.test.tsx`.

| Format | Example (synthetic) | What fills |
| --- | --- | --- |
| JSON object with labelled fields | `{"pwdIdNumber":"0000000000000001","firstName":"Testa","lastName":"Persona"}` | Each recognized label |
| One `Label: value` or `Label=value` per line | `PWD ID No: 00-0000-000-0000002`<br>`Last Name: Persona` | Each recognized label |
| A bare national PWD number (RR-PPMM-BBB-NNNNNNN, with or without dashes) | `00-0000-000-0000003` | ID Number only |
| A link (`https://…`, `www.…`) | `https://registry.example.test/verify?id=1` | Nothing. The link is not opened or looked up. |
| Anything else | | Nothing. The cashier is told to type the details. |

Labels are matched without regard to case, spaces, dots, dashes or underscores.

| Form field | Recognized labels |
| --- | --- |
| ID Number | `idNumber`, `idNo`, `pwdId`, `pwdIdNo`, `pwdIdNumber`, `pwdNumber`, `pwdNo` |
| First Name | `firstName`, `givenName`, `fName` |
| Middle Name | `middleName`, `mName` |
| Last Name | `lastName`, `surname`, `familyName`, `lName` |
| Suffix | `suffix`, `nameExtension`, `extensionName` |
| Street | `street`, `streetAddress`, `houseNoStreet` |
| Barangay | `barangay`, `brgy` |
| City / Municipality | `city`, `municipality`, `cityMunicipality`, `cityMun` |
| Province | `province` |
| Zip Code | `zipCode`, `zip`, `postalCode` |

The parser follows these rules:

- A full `name` or `address` is never split into first, middle and last name, or into street, barangay and city.
  The cashier is told to enter those fields.
- If a payload gives two different values for one field, neither is used.
- Values must be text (a whole number is also accepted for the ID number and zip code). Objects and arrays are ignored.
- A payload longer than 2,048 characters, or one that holds control characters, is refused.

## Filling the form

- Fields that are not in the QR code are never changed.
- If a scanned value would replace a different, nonempty value, the form first shows a review step:
  **Replace details** or **Keep current details**. Choosing **Keep current details** changes nothing. Proceed is
  disabled while the review is open.
- Scanned values are checked against the same rules as typed values: allowed characters, length, the ID number
  rule and a 4-digit zip code. A value that breaks a rule (a name with `ñ` or an accent, for example) is not
  stripped or cut to fit. It is left out, the field is flagged, and the cashier types it from the ID.
- Province, city and barangay are selected only when the name matches exactly one entry in the PSGC list under
  the selected parent. "City of X" and "X City" count as the same name. The matching waits for each list to
  load, and all three levels are set at once, so a later reset cannot undo them. A name that doesn't match is
  flagged on its field. A scanned province that replaces the current one clears the current city and barangay,
  and the review step shows this before anything changes.

## Decoding, privacy and browser support

- Decoding uses [`zxing-wasm`](https://github.com/Sec-ant/zxing-wasm) (a WebAssembly build of ZXing-C++,
  actively maintained) and runs in the browser. Images, camera frames, QR text and the details read from it are
  never uploaded, stored or logged. The only network requests are the PSGC location lists, which the form already
  loads.
- web-pos serves the decoder's `.wasm` file itself from `/vendor/zxing/zxing_reader.wasm`.
  `scripts/copy-zxing-wasm.mjs` copies it there from `node_modules` before `npm run dev` and `npm run build`.
  The copy is not committed. The proxy does not check access for `/vendor/` (it holds only third-party static files).
- Uploads: JPG, PNG or WebP, up to 10 MB and 50 megapixels. The browser decodes the image, and photos larger
  than 2,000 px on a side are scaled down before reading. The same file can be chosen again after a failure.
- Camera: requires a secure context (https or localhost) and `getUserMedia`, which current Chrome, Edge, Firefox
  and Safari (including iOS) support. The camera starts only when the cashier asks for it. The back camera is
  preferred, and **Switch camera** appears when more than one camera is available. Every camera track stops when a
  code is read, when the scan is cancelled, when the modal closes, when the ID type changes to Senior Citizen, and
  when the form unmounts.
