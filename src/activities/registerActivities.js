import { activityRegistry } from '../core/activity/ActivityRegistry.js';
import { HomeActivity } from './HomeActivity.js';
import { CreateBotActivity } from './CreateBotActivity.js';
import { BotListActivity } from './BotListActivity.js';
import { BotDetailActivity } from './BotDetailActivity.js';
import { BotVaultsActivity } from './BotVaultsActivity.js';
import { BotFilesActivity } from './BotFilesActivity.js';
import { BotForceJoinActivity } from './BotForceJoinActivity.js';
import { BotAdminsActivity } from './BotAdminsActivity.js';
import { BotUsersActivity } from './BotUsersActivity.js';
import { BotSettingsActivity } from './BotSettingsActivity.js';
import { BotRelayActivity } from './BotRelayActivity.js';
import { MyVaultsActivity } from './MyVaultsActivity.js';
import { HelpActivity } from './HelpActivity.js';
import { AdminLaunchActivity } from './AdminLaunchActivity.js';

let registered = false;

export function registerAllActivities() {
  if (registered) return;
  registered = true;

  activityRegistry.register('home', () => new HomeActivity());
  activityRegistry.register('create_bot', () => new CreateBotActivity());
  activityRegistry.register('bot_list', () => new BotListActivity());
  activityRegistry.register('bot_detail', () => new BotDetailActivity());
  activityRegistry.register('bot_vaults', () => new BotVaultsActivity());
  activityRegistry.register('bot_files', () => new BotFilesActivity());
  activityRegistry.register('bot_force_join', () => new BotForceJoinActivity());
  activityRegistry.register('bot_admins', () => new BotAdminsActivity());
  activityRegistry.register('bot_users', () => new BotUsersActivity());
  activityRegistry.register('bot_settings', () => new BotSettingsActivity());
  activityRegistry.register('bot_relay', () => new BotRelayActivity());
  activityRegistry.register('my_vaults', () => new MyVaultsActivity());
  activityRegistry.register('help', () => new HelpActivity());
  activityRegistry.register('admin_launch', () => new AdminLaunchActivity());
}
