import { Module } from '@nestjs/common';
import { PeaqService } from './peaq.service';
import { PeaqController } from './peaq.controller';
import { PeaqSdkModule } from '../peaqsdk/peaqSdk.module';

@Module({
  imports: [
    // PEAQ_WSS_SERVER_URL, if set, overrides this default.
    PeaqSdkModule.register({ wssServerUrl: 'wss://quicknode1.peaq.xyz' }),
  ],
  controllers: [PeaqController],
  providers: [PeaqService],
})
export class PeaqModule {}
