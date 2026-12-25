'use strict';
// The window's whole access to the computer: these commands and events, nothing else.
(function () {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  const on = (name) => (cb) => listen(name, (e) => cb(e.payload));
  window.api = {
    pickFiles: () => invoke('pick_files'),
    onFilesAdded: on('files:added'),
    onDrag: on('drag'),
    listJobs: () => invoke('list_jobs'),
    onJobUpdate: on('job:update'),
    onJobRemoved: on('job:removed'),
    removeJob: (id) => invoke('remove_job', { id }),
    clearJobs: () => invoke('clear_jobs'),
    getSettings: () => invoke('get_settings'),
    setSettings: (partial) => invoke('set_settings', { partial }),
    pickSaveFolder: () => invoke('pick_save_folder'),
    saveAll: () => invoke('save_all'),
    saveOneAs: (id) => invoke('save_one_as', { id }),
    reveal: (id) => invoke('reveal', { id }),
    copyErrorDetail: (id) => invoke('copy_error', { id }),
    getAppInfo: () => invoke('app_info'),
    openLink: (key) => invoke('open_link', { key }),
    onMenuCommand: on('menu:command'),
  };
})();
