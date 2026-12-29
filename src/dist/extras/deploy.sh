#!/bin/sh

# Use this script as forced command of an authorized SSH key:
# command="/home/helma/extras/deploy.sh" ssh-ed25519 AAAAC3NzaC…

case "$SSH_ORIGINAL_COMMAND" in
  ping)
    echo pong
    ;;

  restart)
    printf 'Restarting Helma… '
    # Do not start Helma if it was stopped on purpose
    sudo /bin/systemctl try-restart helma && printf '%s\n' 'done.'
    ;;

  commit\ *)
    set -- $SSH_ORIGINAL_COMMAND
    shift
    git add --all
    git diff --cached --quiet || git commit --message "$*"
    ;;

  *)
    # Allow any rsync command but restrict it to the installation directory
    rrsync -wo /home/helma
    ;;
esac
