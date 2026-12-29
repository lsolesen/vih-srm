(function () {
  window.SRM = window.SRM || {};
  var showError = window.SRM.utils.showError;
  var ctrl = null;

  function getCtrl() {
    if (!ctrl) {
      ctrl = window.SRM.harness.hardware.createBleHeartRateController({ onError: showError });
    }
    return ctrl;
  }

  window.SRM.bleHr = {
    toggleBleHr: function (cb) { return getCtrl().toggleBleHr(cb); },
    getActiveHr: function () { return getCtrl().getActiveHr(); },
    isConnected: function () { return getCtrl().isConnected(); }
  };
})();
