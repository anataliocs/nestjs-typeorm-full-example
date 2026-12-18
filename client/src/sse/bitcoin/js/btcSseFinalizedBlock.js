import { SSEConnect } from '../../common/sseConnect.js';
import { createLinkBtc } from '../../../../util/utils.js';

const eventSource = new SSEConnect(
  'http://127.0.0.1:3000/bitcoin/sse/finalized-blocks/',
  createLinkBtc,
);

// Close SSE connection
document
  .querySelector('#close-connection-button')
  .addEventListener('click', () => {
    console.log('Closing SSE connection...');
    eventSource.closeEventSource();
  });
