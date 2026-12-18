/** Solscan link for a Solana block. */
export function createLinkSol(block) {
  const link = document.createElement('a');
  link.href = `https://solscan.io/block/${block.blockNumber}`;
  link.text = `View Block ${block.blockNumber} on Solscan.io`;
  link.target = '_blank';
  link.title = 'Open Block in Solscan.io';
  return link;
}

/** Etherscan link for an Ethereum block. */
export function createLinkEth(block) {
  const link = document.createElement('a');
  link.href = `https://etherscan.io/block/${block.blockNumber}`;
  link.text = `View Block ${block.blockNumber} on Etherscan`;
  link.target = '_blank';
  link.title = 'Open Block in Etherscan';
  return link;
}

/** mempool.space link for a Bitcoin block: by hash when known, else by height. */
export function createLinkBtc(block) {
  const id = block.hash || block.blockNumber;
  const link = document.createElement('a');
  link.href = `https://mempool.space/block/${id}`;
  link.text = `View Block ${block.blockNumber} on mempool.space`;
  link.target = '_blank';
  link.title = 'Open Block in mempool.space';
  return link;
}
