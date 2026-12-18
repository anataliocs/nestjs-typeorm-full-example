import { Block } from 'bitcoinjs-lib';
import { BitcoinBlockAtHeight } from '../bitcoin.sdk.service';

/**
 * Bitcoin mainnet genesis block (height 0), as returned by
 * `getblock 000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f 0`.
 */
export const GENESIS_HASH =
  '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';

export const GENESIS_BLOCK_HEX =
  '0100000000000000000000000000000000000000000000000000000000000000000000003ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a29ab5f49ffff001d1dac2b7c0101000000010000000000000000000000000000000000000000000000000000000000000000ffffffff4d04ffff001d0104455468652054696d65732030332f4a616e2f32303039204368616e63656c6c6f72206f6e206272696e6b206f66207365636f6e64206261696c6f757420666f722062616e6b73ffffffff0100f2052a01000000434104678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5fac00000000';

/** First 80 bytes of the genesis block, as returned by `getblockheader <hash> false`. */
export const GENESIS_HEADER_HEX = GENESIS_BLOCK_HEX.slice(0, 160);

export const GENESIS_DATE_ISO = '2009-01-03T18:15:05.000Z';
export const GENESIS_NONCE = 2083236893;

/**
 * Genesis block with one byte of the coinbase message changed
 * ("The Times" -> "Uhe Times"). The header (and its hash) is untouched,
 * so only the merkle root check can detect the tampering.
 */
export const TAMPERED_GENESIS_BLOCK_HEX = GENESIS_BLOCK_HEX.replace(
  '5468652054696d6573',
  '5568652054696d6573',
);

/** Decoded `bitcoinjs-lib` fixtures for mocking `BitcoinSdkService`. */
export const mockGenesisHeader = (height = 0): BitcoinBlockAtHeight => ({
  height,
  hash: GENESIS_HASH,
  block: Block.fromHex(GENESIS_HEADER_HEX),
});

export const mockGenesisBlock = (height = 0): BitcoinBlockAtHeight => ({
  height,
  hash: GENESIS_HASH,
  block: Block.fromHex(GENESIS_BLOCK_HEX),
});

/** Build a `fetch` Response carrying a JSON-RPC body. */
export const jsonRpcResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
