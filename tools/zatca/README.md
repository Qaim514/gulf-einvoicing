# ZATCA's offline tool

The app already runs ZATCA's official rule files (version 3.4.9) before it sends an invoice. ZATCA's own tool also checks the hash, the stamp and the QR code.

1. Log in at the [ZATCA developer portal](https://sandbox.zatca.gov.sa) and download the "Compliance and Enablement Toolbox" (the SDK).
2. Unpack it, so that `tools/zatca/sdk/Apps` and `tools/zatca/sdk/Configuration` exist. Git ignores this folder.
3. Make fresh samples and run the tool:

```sh
pnpm samples
docker build -t zatca-tool tools/zatca
docker run --rm -v "$PWD/samples:/samples" zatca-tool
```

The samples are signed with a throwaway certificate. The tool may warn that ZATCA did not issue it.
