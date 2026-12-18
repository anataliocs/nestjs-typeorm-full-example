import { WebSocketSubscribeDto } from './dto/websocket-subscribe.dto';
import { of } from 'rxjs';
import { WsResponse } from '@nestjs/websockets';
import { IndexedBlock } from './block-stream';

export type WsError = {
  message: string;
};

/** SSE `MessageEvent` for an indexed block; `id` is the block height (sequential). */
export function toMessageEvent<DataType>({
  height,
  block,
}: IndexedBlock<DataType>): MessageEvent<DataType> {
  return {
    type: 'message',
    id: height,
    data: block,
    retry: 0,
  } as unknown as MessageEvent<DataType>;
}

/** WebSocket `WsResponse` for an indexed block. */
export function toWsResponse<DataType>({
  block,
}: IndexedBlock<DataType>): WsResponse<DataType> {
  return {
    type: 'events',
    data: block,
  } as unknown as WsResponse<DataType>;
}

export function errorMsgWsResponse(payload: WebSocketSubscribeDto) {
  return of({
    event: 'error',
    data: {
      message: `Invalid topic: ${payload.topic}`,
    } as WsError,
  } as unknown as WsResponse<WsError>);
}
