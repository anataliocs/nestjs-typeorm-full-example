import { Controller, Get, Header, HttpCode, Version } from '@nestjs/common';
import { Observable } from 'rxjs';
import { BitcoinService } from './bitcoin.service';
import { BitcoinBlockNumber } from './dto/bitcoin-block-number';
import { BitcoinFinalizedBlock } from './dto/bitcoin-finalized-block';

@Controller('/bitcoin')
export class BitcoinController {
  constructor(private readonly bitcoinService: BitcoinService) {}

  @Version('1')
  @Get('/server-status')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  getServerStatus(): string {
    return this.bitcoinService.serverStatusForApi();
  }

  @Version('1')
  @Get('/block-number')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'application/json; charset=utf-8')
  @HttpCode(200)
  getBlockNumber(): Observable<BitcoinBlockNumber> {
    return this.bitcoinService.blockNumberForApi();
  }

  @Version('1')
  @Get('/finalized-block')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Type', 'application/json; charset=utf-8')
  @HttpCode(200)
  getFinalizedBlock(): Observable<BitcoinFinalizedBlock> {
    return this.bitcoinService.finalizedBlockForApi();
  }
}
