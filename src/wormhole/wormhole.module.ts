import { Module } from '@nestjs/common';
import evm from '@wormhole-foundation/sdk/evm';
import solana from '@wormhole-foundation/sdk/solana';
import { WormholeService } from './wormhole.service';
import { WormholeController } from './wormhole.controller';
import { WormholeSdkModule } from '../wormholesdk/wormholeSdk.module';

@Module({
  imports: [
    WormholeSdkModule.register({
      wormholeNetwork: 'Testnet',
      platformArray: [evm, solana],
    }),
  ],
  controllers: [WormholeController],
  providers: [WormholeService],
})
export class WormholeModule {}
