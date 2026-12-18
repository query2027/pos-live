#!/usr/bin/env sh
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null 2>&1 || { echo "Node.js is not installed. In Termux run: pkg install nodejs"; exit 1; }

case " $* " in
  *" --reset "*)
    dir="${DATA_DIR:-data}"
    [ -d "$dir" ] || { echo "No local demo data found in $dir. Nothing to delete."; exit 0; }
    printf "This permanently deletes the local demo data (accounts, tenants, payments, photos) in %s/%s. Type yes to continue: " "$(pwd)" "$dir"
    read -r answer
    if [ "$answer" = "yes" ]; then rm -rf "$dir" && echo "Local demo data deleted."; else echo "Cancelled. Nothing was deleted."; fi
    exit 0
    ;;
esac

case " $* " in
  *" --local "*) ;;
  *) [ -f .env ] || { cp .env.example .env; echo "Created .env from .env.example. Fill in your Supabase details and run ./start.sh again, or run ./start.sh --local to try the app without Supabase."; exit 1; } ;;
esac

command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
exec node server.mjs "$@"
