import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  WsResponse,
} from '@nestjs/websockets';
import { Logger, ValidationPipe } from '@nestjs/common';
import { map, Observable } from 'rxjs';
import { Server } from 'ws';
import { IncomingMessage } from 'node:http';
import { BitcoinService } from './bitcoin.service';
import { WebSocketSubscribeDto } from '../common/dto/websocket-subscribe.dto';
import {
  errorMsgWsResponse,
  toWsResponse,
  WsError,
} from '../common/message-utils';
import { BitcoinBlockNumber } from './dto/bitcoin-block-number';
import { BitcoinFinalizedBlock } from './dto/bitcoin-finalized-block';

export const BITCOIN_SUBSCRIBE_EVENT = 'bitcoin-subscribe-blocks';

@WebSocketGateway({ cors: { origin: '*' } })
export class BitcoinGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(BitcoinGateway.name);

  @WebSocketServer() server: Server;

  constructor(private readonly bitcoinService: BitcoinService) {}

  /**
   * Subscribe with `{"event":"bitcoin-subscribe-blocks","data":{"client":"<name>","topic":"<topic>"}}`
   * where topic is `block-number` or `finalized-blocks`.
   */
  @SubscribeMessage(BITCOIN_SUBSCRIBE_EVENT)
  onEvent(
    @MessageBody(new ValidationPipe()) payload: WebSocketSubscribeDto,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    @ConnectedSocket() _client: WebSocket,
  ): Observable<
    WsResponse<BitcoinBlockNumber | BitcoinFinalizedBlock | WsError>
  > {
    this.logger.log(
      `Event: ${BITCOIN_SUBSCRIBE_EVENT} Client: ${payload.client} Topic: ${payload.topic}`,
    );

    switch (payload.topic) {
      case 'block-number':
        return this.newBlocksStream();
      case 'finalized-blocks':
        return this.finalizedBlocksStream();
      default:
        return errorMsgWsResponse(payload);
    }
  }

  private newBlocksStream(): Observable<WsResponse<BitcoinBlockNumber>> {
    return this.bitcoinService
      .newBlocksStream()
      .pipe(map(toWsResponse<BitcoinBlockNumber>));
  }

  private finalizedBlocksStream(): Observable<
    WsResponse<BitcoinFinalizedBlock>
  > {
    return this.bitcoinService
      .finalizedBlocksStream()
      .pipe(map(toWsResponse<BitcoinFinalizedBlock>));
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  handleDisconnect(_client: any) {
    this.logger.log(`Received Websocket Disconnect`);
  }

  handleConnection(_client: any, ...args: any[]) {
    const request = args[0] as IncomingMessage | undefined;
    this.logger.log(
      `Connected Websocket: ${request?.rawHeaders?.join(' ') ?? ''}`,
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  afterInit(_server: Server) {
    this.logger.log(`WebSocket Gateway Initialized`);
  }
}
