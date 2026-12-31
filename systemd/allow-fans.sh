#!/bin/sh
# Lets the account that runs this with sudo set fan speeds, so that the dashboard can. Run it once on the server:
#   sudo sh systemd/allow-fans.sh
# To take it back:
#   sudo sh systemd/allow-fans.sh --undo
#
# It loads the driver for the fan chip on many motherboards at each start, and gives the account's group write access to
# the power and mode of each fan on that chip and on NZXT Kraken coolers. It changes no speed.
set -eu
module=/etc/modules-load.d/signallab-fans.conf
rule=/etc/udev/rules.d/90-signallab-fans.rules

if [ "$(id -u)" != 0 ] || [ -z "${SUDO_USER:-}" ] || [ "$SUDO_USER" = root ]; then
  echo 'Run this with sudo, from the account that runs the dashboard.' >&2
  exit 1
fi
group=$(id -gn "$SUDO_USER")

if [ "${1:-}" = --undo ]; then
  rm -f "$module" "$rule"
  udevadm control --reload
  for chip in /sys/class/hwmon/hwmon*; do
    for file in "$chip"/pwm[0-9] "$chip"/pwm[0-9]_enable; do
      if [ -e "$file" ]; then chgrp root "$file"; chmod g-w "$file"; fi
    done
  done
  echo 'Done. Only an administrator can set fan speeds now.'
  exit 0
fi

echo nct6775 > "$module"
cat > "$rule" <<END
# Written by systemd/allow-fans.sh in the dashboard's repository.
ACTION=="add|change", SUBSYSTEM=="hwmon", ATTR{name}=="nct6*|x53|z53|kraken*", RUN+="/bin/sh -c 'for f in /sys%p/pwm[0-9] /sys%p/pwm[0-9]_enable; do chgrp $group \$\$f && chmod g+w \$\$f; done'"
END
modprobe nct6775 || echo 'This machine has no such chip, so only other fans can be set.'
udevadm control --reload
udevadm trigger --action=change --subsystem-match=hwmon
udevadm settle

echo "Fans that $SUDO_USER can set now:"
for file in /sys/class/hwmon/hwmon*/pwm[0-9]_enable; do
  [ -e "$file" ] || continue
  chip=$(dirname "$file"); channel=$(basename "$file" _enable); channel=${channel#pwm}
  if [ "$(stat -c %G "$file")" = "$group" ]; then
    echo "  $(cat "$chip/name") $channel: $(cat "$chip/fan${channel}_input" 2>/dev/null || echo '?') RPM"
  fi
done
echo 'Next, turn on fan control in the Access card, or set "fan-control" to true in ~/.local/state/signallab-dashboard/config/switches.json.'
