import type CsnetApp from './app.js';
import type { WidgetHomey, WidgetRequest } from './lib/widgetApi.js';

const app = (homey: WidgetHomey) => homey.app as CsnetApp;
const maintenance = (homey: WidgetHomey) => app(homey).maintenance;

/**
 * The app's Web API, used by its settings page. Signed-in users only. The routes and what
 * they exchange: lib/report/request.ts.
 */
export default {
  async getJournalDays({ homey }: WidgetRequest) {
    return app(homey).journal.days();
  },
  async getJournalDay({ homey, query }: WidgetRequest) {
    const csv = await app(homey).journal.read(query.day);
    if (csv === null) throw new Error(homey.__('settings.journal_none'));
    return { csv };
  },
  async deleteJournal({ homey }: WidgetRequest) {
    await maintenance(homey).clearReadings();
    return true;
  },
  async getMaintenance({ homey }: WidgetRequest) {
    return maintenance(homey).state();
  },
  async putMaintenanceProfile({ homey, body }: WidgetRequest) {
    return maintenance(homey).putProfile(body);
  },
  async getReportAvailability({ homey, query }: WidgetRequest) {
    return maintenance(homey).availability(query);
  },
  async postReport({ homey, body }: WidgetRequest) {
    return maintenance(homey).startReport(body);
  },
  async getReportStatus({ homey, query }: WidgetRequest) {
    return maintenance(homey).reportStatus(query);
  },
  async getReportPreview({ homey, query }: WidgetRequest) {
    return maintenance(homey).reportPreview(query);
  },
  async getReportFile({ homey, query }: WidgetRequest) {
    return maintenance(homey).reportFile(query);
  },
  async deleteReport({ homey, query }: WidgetRequest) {
    return maintenance(homey).cancelReport(query);
  },
  async getEvents({ homey, query }: WidgetRequest) {
    return maintenance(homey).events(query);
  },
  async postEventAcknowledge({ homey, body }: WidgetRequest) {
    return maintenance(homey).acknowledge(body);
  },
  async postEventComment({ homey, body }: WidgetRequest) {
    return maintenance(homey).comment(body);
  },
  async getChanges({ homey, query }: WidgetRequest) {
    return maintenance(homey).changes(query);
  },
  async getInterventions({ homey, query }: WidgetRequest) {
    return maintenance(homey).interventions(query);
  },
  async postIntervention({ homey, body }: WidgetRequest) {
    return maintenance(homey).postIntervention(body);
  },
  async deleteIntervention({ homey, query }: WidgetRequest) {
    return maintenance(homey).deleteIntervention(query);
  },
  async deleteData({ homey }: WidgetRequest) {
    return maintenance(homey).clearData();
  },
};
