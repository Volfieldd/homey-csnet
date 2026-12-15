import Homey from 'homey';

/**
 * CSNet Home app.
 *
 * Phase 0: empty shell. From phase 1 on, the app owns the single CSNet Manager
 * client (login, polling, serialized writes) that every device reads from.
 */
export default class CsnetApp extends Homey.App {

  override async onInit(): Promise<void> {
    this.log('CSNet Home has been initialized');
  }

}
