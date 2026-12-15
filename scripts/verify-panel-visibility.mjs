import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Model GNOME Shell's outer panel container and drive the actual extension
// lifecycle with a controlled preference file and session-bus service.
const source = readFileSync(new URL('../desktop/gnome-panel/extension.js', import.meta.url), 'utf8')
    .replace(/^import .*;$/gm, '')
    .replace('export default class', 'globalThis.Panel = class');

async function check(saved) {
    let preference = saved;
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
            load_contents: () => [true, Buffer.from(`${preference}\nboth\n`)],
            monitor_file: () => ({ connect: (_, callback) => { onChanged = callback; } }),
        }) },
        FileMonitorFlags: { WATCH_MOVES: 1 },
        Subprocess: { new: () => { started++; } },
        SubprocessFlags: { NONE: 0 },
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
        TextDecoder, Gio, PACKAGE_VERSION: '51', Extension: class {},
        GLib: { build_filenamev: parts => parts.join('/'), get_user_config_dir: () => '/config',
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

    // The recorder may already be active. Only the desktop D-Bus owner
    // appears later, and even a positive rate reply must honor saved off.
    panel.enable();
    hidden();
    onVanished();
    assert.equal(started, Number(saved === 'on'));
    onAppeared();
    await flush();
    if (saved === 'off') hidden();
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

await check('off');
await check('on');
console.log('PASS: saved off/on, late desktop owner, live toggle, and stale reply after disabling');
