import { createNativeDeflateRawCodec } from "../../../modules/paseo-compression";

// Hermes has no DecompressionStream. Keep the output cap in the native
// decoder, not just in the ZIP metadata or a check after allocation.
export const nativeInflater = createNativeDeflateRawCodec()?.decode;
