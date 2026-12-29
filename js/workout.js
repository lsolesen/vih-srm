(function () {
  window.SRM = window.SRM || {};

  function getDomain() {
    var d = window.SRM && window.SRM.harness && window.SRM.harness.domain;
    if (!d) throw new Error('SRM domain harness er ikke indlæst endnu.');
    return d;
  }

  window.SRM.workout = {
    get PRESETS() {
      return getDomain().WORKOUT_PRESETS;
    },
    parseWorkoutAuto: function (content, filename, ftp) {
      return getDomain().parseWorkoutAuto(content, filename, ftp);
    },
    totalDurationSec: function (workout) {
      return getDomain().totalDurationSec(workout);
    }
  };
})();
