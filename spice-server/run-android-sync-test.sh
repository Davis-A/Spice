#!/bin/zsh
# Start a throwaway spice-server, make two users, and run the Android end-to-end sync test against it.
# Uses adb reverse so the device reaches the server at its own 127.0.0.1. Set ANDROID_SERIAL to pick the emulator.
set -e
# Its own port, so it doesn't clash with a real server on 8787.
port=${SPICE_TEST_PORT:-8799}
here=${0:A:h}
cd $here
cargo build -q
tmp=$(mktemp -d)
bin=$here/target/debug/spice-server
alice=$($bin --db $tmp/t.db adduser alice alice | sed -n 's/token: //p')
bob=$($bin --db $tmp/t.db adduser bob bob | sed -n 's/token: //p')
$bin --db $tmp/t.db serve --listen 127.0.0.1:$port 2>$tmp/server.log &
server=$!
trap "kill $server; adb reverse --remove tcp:$port >/dev/null 2>&1; rm -rf $tmp" EXIT
adb reverse tcp:$port tcp:$port >/dev/null
sleep 1
cd $here/../spice
export JAVA_HOME=${JAVA_HOME:-"/Applications/Android Studio.app/Contents/jbr/Contents/Home"}
./gradlew -q :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=app.spice.grocery.sync.SyncEndToEndTest \
  -Pandroid.testInstrumentationRunnerArguments.syncServer=http://127.0.0.1:$port \
  -Pandroid.testInstrumentationRunnerArguments.aliceToken=$alice \
  -Pandroid.testInstrumentationRunnerArguments.bobToken=$bob
echo "sync end-to-end test passed"
