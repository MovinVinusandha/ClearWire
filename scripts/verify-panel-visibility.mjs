import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Model GNOME Shell's outer panel container and drive the actual extension
// lifecycle with a controlled preference file and session-bus service.
const source = readFileSync(new URL('../desktop/gnome-panel/extension.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'globalThis.Panel = class');

async function check(autoStart) {
    let preference = autoStart ? 'off' : 'on';
    const recorderActions = [];
    let finishStartup;
    let replyEnabled = true; // A surviving desktop can still report its cached value.
    let started = 0;
    let attached = 0;
    let onAppeared, onVanished, onChanged;
    let pendingReply;
    class Actor {
        visible = true;
        hide() { this.visible = false; }
        show() { this.visible = true; }
        add_child() {}
        add_style_class_name() {}
        remove_style_class_name() {}
        connect() {}
    }
    class Button extends Actor {
        container = new Actor();
        menu = { actor: new Actor(), addMenuItem() {}, addAction() {}, connect() {}, close() {} };
    }
    const Gio = {
        Cancellable: class { is_cancelled() { return false; } },
        File: { new_for_path: () => ({
            load_contents: () => [true, Buffer.from(preference)],
            replace_contents: bytes => { preference = Buffer.from(bytes).toString(); },
            monitor_file: () => ({ connect: (_, callback) => { onChanged = callback; } }),
        }) },
        FileMonitorFlags: { WATCH_MOVES: 1 },
        FileCreateFlags: { REPLACE_DESTINATION: 1 },
        Subprocess: { new: args => {
            if (args.includes('show')) return {
                communicate_utf8_async: (_input, _cancel, callback) => { finishStartup = () => callback({
                    communicate_utf8_finish: () => [true, `LoadState=loaded\nFragmentPath=/usr/lib/systemd/user/traffic-monitor.service\nUnitFileState=${autoStart ? 'enabled' : 'disabled'}\n`],
                    get_successful: () => true,
                }); },
            };
            if (args.includes('--panel-only')) started++;
            else recorderActions.push(args.at(-2));
        } },
        SubprocessFlags: { NONE: 0, STDOUT_PIPE: 1, STDERR_SILENCE: 2 },
        BusNameOwnerFlags: { DO_NOT_QUEUE: 0 },
        BusNameWatcherFlags: { NONE: 0 },
        DBusCallFlags: { NO_AUTO_START: 0 },
        bus_own_name_on_connection() {},
        bus_watch_name_on_connection(_bus, _name, _flags, appeared, vanished) {
            onAppeared = appeared;
            onVanished = vanished;
        },
        DBus: { session: { call(_name, _path, _iface, method, _args, _type, _flags, _time, _cancel, callback) {
            assert.equal(method, 'GetState');
            pendingReply = () => callback({ call_finish: () => ({
                deepUnpack: () => [replyEnabled, '↓ 1 KB/s', 'hour', -1, '', ''],
            }) });
        } } },
    };
    const context = vm.createContext({
        TextDecoder, TextEncoder, Gio, PACKAGE_VERSION: '51', Extension: class {},
        GLib: { build_filenamev: parts => parts.join('/'), get_user_runtime_dir: () => '/runtime',
            find_program_in_path: () => '/usr/bin/traffic-monitor-desktop', timeout_add_seconds: () => 1 },
        Clutter: { ActorAlign: {}, Orientation: {} },
        St: { Label: Actor, BoxLayout: Actor, DrawingArea: Actor },
        PopupMenu: { PopupBaseMenuItem: Actor, PopupSeparatorMenuItem: Actor },
        PanelMenu: { Button },
        Main: { panel: { addToStatusArea(_uuid, button) { attached++; button.container.show(); } } },
    });
    vm.runInContext(source, context);
    const panel = new context.Panel();
    const hidden = () => {
        assert.equal(panel._button.visible, false);
        assert.equal(panel._button.container.visible, false);
    };
    const flush = async () => {
        pendingReply?.();
        pendingReply = null;
        await Promise.resolve();
    };

    // Start with the opposite visibility from a preceding login. The
    // desktop may connect later and report a positive rate even when hidden.
    panel.enable();
    hidden();
    onVanished();
    assert.equal(started, 0);
    finishStartup();
    assert.equal(preference, autoStart ? 'on' : 'off');
    assert.deepEqual(recorderActions, [autoStart ? 'start' : 'stop']);
    assert.equal(started, Number(autoStart));
    onAppeared();
    await flush();
    if (!autoStart) hidden();
    else assert.equal(panel._button.container.visible, true);
    assert.equal(attached, 1);

    preference = 'on';
    replyEnabled = true;
    onChanged();
    await flush();
    assert.equal(panel._button.container.visible, true);
    const refresh = panel._refresh();
    preference = 'off';
    onChanged();
    hidden();
    await flush();
    await refresh;
    hidden();
    assert.equal(attached, 1);
}

await check(false);
await check(true);
console.log('PASS: login defaults and recorder actions, late desktop owner, session override, and stale reply');
