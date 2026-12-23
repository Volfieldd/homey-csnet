import type CsnetApp from './app.js';
import type { WidgetHomey, WidgetRequest } from './lib/widgetApi.js';

const journal = (homey: WidgetHomey) => (homey.app as CsnetApp).journal;

/** The app's Web API, used by its settings page. Signed-in users only. */
export default {
  async getJournalDays({ homey }: WidgetRequest) {
    return journal(homey).days();
  },
  async getJournalDay({ homey, query }: WidgetRequest) {
    const csv = await journal(homey).read(query.day);
    if (csv === null) throw new Error(homey.__('settings.journal_none'));
    return { csv };
  },
  async deleteJournal({ homey }: WidgetRequest) {
    await journal(homey).clear();
    return true;
  },
};
