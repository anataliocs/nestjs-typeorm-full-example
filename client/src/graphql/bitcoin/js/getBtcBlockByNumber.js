import { createLinkBtc } from '../../../../util/utils.js';
import {
  displayGraphQLErrors,
  displayMessage,
  displayResults,
  graphQLRequest,
} from '../../common/graphqlClient.js';

export async function getBtcBlockByNumber() {
  const input = document.getElementById('blockNumber').value;
  const blockNumber = Number(input);

  // Block heights are non-negative integers (GraphQL Int!).
  if (input === '' || !Number.isInteger(blockNumber) || blockNumber < 0) {
    alert('Please enter a valid block number');
    return;
  }

  const query = `
        query GetBitcoinBlockByNumber($blockNumber: Int!) {
          getBitcoinBlockByNumber(blockNumber: $blockNumber) {
            blockNumber
            creationDate
            hash
            nonce
            transactionCount
          }
        }
      `;

  try {
    const response = await graphQLRequest(query, blockNumber);

    if (response.errors) {
      displayGraphQLErrors(response.errors);
      return;
    }

    const block = response.data.getBitcoinBlockByNumber;
    if (block === null) {
      displayMessage(
        `Block ${blockNumber} not found: the chain has not reached this height yet.`,
      );
      return;
    }
    displayResults(block, createLinkBtc(block));
  } catch (error) {
    displayGraphQLErrors(error.message);
    console.log(error);
  }
}

// Prefill with the latest finalized block, which exists on every network.
async function prefillFinalizedBlockNumber() {
  try {
    const res = await fetch('http://127.0.0.1:3000/v1/bitcoin/finalized-block');
    const { blockNumber } = await res.json();
    if (Number.isInteger(blockNumber)) {
      document.getElementById('blockNumber').value = blockNumber;
    }
  } catch (error) {
    console.log('Could not load the finalized block number', error);
  }
}

document
  .querySelector('#get-block-by-number-button')
  .addEventListener('click', async () => {
    console.log('Getting block by number...');
    await getBtcBlockByNumber();
  });

await prefillFinalizedBlockNumber();
