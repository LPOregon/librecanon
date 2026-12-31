# CI only: `playwright install` with a time limit and one retry, since the download and apt have each run past ten minutes.
set -u
install() { timeout --kill-after=30s 4m npm --prefix app exec -- playwright install "$@"; }
install "$@" && exit 0
# A timed-out --with-deps leaves root's apt holding the lock: this user's signal does not reach it.
sudo pkill -x 'apt-get|dpkg' || true
# The signal returns at once; the lock is free only when they have gone.
for _ in $(seq 20); do pgrep -x 'apt-get|dpkg' >/dev/null || break; sleep 1; done
sudo pkill -KILL -x 'apt-get|dpkg' || true
sudo dpkg --configure -a || true
install "$@"
