# ZATCA's sandbox

This page is made by `pnpm sandbox`. It sends invented invoices to ZATCA's public test system and writes down the answers. Last run: 2026-12-29.

- It accepted **24 of 24** correct files, none with a warning.
- It refused **10 of 10** files that were wrong on purpose, not counting the mistakes it does not look at.

"Check" is the compliance check that comes before the certificate for real use. "Send" uses that certificate: business invoices are cleared and consumer invoices are reported.

| Correct file | Check | Send |
| --- | --- | --- |
| Business invoice | cleared | cleared |
| Business credit note | cleared | cleared |
| Consumer invoice | reported | reported |
| Consumer credit note | reported | reported |
| Discount on a line | cleared | cleared |
| Prices with many decimals | reported | reported |
| Arabic names and signs | cleared | cleared |
| Export of services, zero tax | cleared | cleared |
| Exempt financial service | cleared | cleared |
| Outside of the tax | cleared | cleared |
| Four kinds of tax on one invoice | cleared | cleared |
| In US dollars | cleared | cleared |

| Wrong on purpose | Check | Send |
| --- | --- | --- |
| The hash belongs to another file | refused: invalid-invoice-hash | refused: invalid-invoice-hash |
| The total was changed after signing | refused: invalid-invoice-hash, BR-CO-15 | refused: invalid-invoice-hash, BR-CO-15 |
| The seller invoices itself | refused: BR-CUSTOM-VALIDATION-01 | refused: BR-CUSTOM-VALIDATION-01 |
| The seller has another tax number than the certificate | accepted, it does not look at this | refused: certificate-permissions |
| The QR code belongs to another invoice | refused: invoiceHash_QRCODE_INVALID, INVOICE_SIGNATURE_VALUE_QRCODE_INVALID | refused: invoiceHash_QRCODE_INVALID, publicKey_QRCODE_INVALID, INVOICE_SIGNATURE_VALUE_QRCODE_INVALID, CERTIFICATE_SIGNATURE_QRCODE_INVALID |
| The signing time was changed in the stamp | accepted, it does not look at this | refused: signed-properties-hashing |
| Signed with another key | accepted, it does not look at this | accepted, it does not look at this |

## What this does not prove

- Passing the sandbox is not an approval by ZATCA. A real product must still connect to the simulation and the live system with its own tax number.
- The sandbox gives everyone the same certificate for the "Send" step, with the tax number 399999999900003. That certificate does not hold our key, and the sandbox accepts a signature made with another key. So it does not prove that our signatures are right. The tests in `packages/core` check the signatures with the certificate's own key.
- It keeps nothing, so it does not notice a missing counter or a wrong previous hash. The app checks its own chain.

## The whole app

`pnpm sandbox:app` starts the app, connects a unit to the sandbox and sends invoices and credit notes through the queue. It checks that each one is sent once and accepted, and that the chain is unbroken.
