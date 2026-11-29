/* The main app and technician portal use their own normal navigation guards. */
window.createDashboardRecordNavigation = function(openSource, showDashboard) {
  let opening = false, returning = false;
  const dashboard = () => window.ClassifireHomeDashboards;
  return {
    openSource,
    async openRecord(source, row) {
      if (opening || returning) return false;
      opening = true;
      try { return await openSource(source, row); }
      finally { opening = false; }
    },
    shouldReturn() { return !opening && !returning && dashboard()?.hasReturn(); },
    async returnToDashboard() {
      if (!this.shouldReturn()) return false;
      returning = true;
      try { return Boolean(await showDashboard()); }
      finally { returning = false; }
    },
    recordClosed(source, id, file) {
      if (!opening && !returning && dashboard()?.isReturnRecord(source,id,file)) dashboard().clearReturn();
    },
    viewChanged() {
      if (!opening && !returning && dashboard()?.hasReturn()) dashboard().clearReturn();
    }
  };
};
