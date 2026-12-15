import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import { PACKAGE_VERSION } from 'resource:///org/gnome/shell/misc/config.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { calendarColumns, calendarLabel, calendarStart, elapsedCalendarColumns, localDateLabel } from './calendar.js';
import { availablePeriod } from './timeRange.js';
import { exactBytes, sumBytes, usageBytes } from './trafficBytes.js';

const SERVICE = 'io.traffic_monitor.Panel';
const PATH = '/io/traffic_monitor/Panel';
const HOST = 'io.traffic_monitor.PanelHost';
let sessionInitialized = false;
const buckets = 60;
const seconds = 5;
const vertical = Number.parseInt(PACKAGE_VERSION, 10) >= 48
    ? { orientation: Clutter.Orientation.VERTICAL } : { vertical: true };

function label(text, style = '') {
    return new St.Label({ text, style_class: style, y_align: Clutter.ActorAlign.CENTER });
}

function call(method, params, cancellable) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(SERVICE, PATH, SERVICE, method, params, null,
            Gio.DBusCallFlags.NO_AUTO_START, 5000, cancellable, (bus, result) => {
                try {
                    resolve(bus.call_finish(result).deepUnpack());
                } catch (error) {
                    reject(error);
                }
            });
    });
}

export default class ClearWirePanel extends Extension {
    enable() {
        this._lifetime = new Gio.Cancellable();
        this._button = new PanelMenu.Button(0.5, 'ClearWire traffic');
        this._button.hide();
        this._preferences = Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_runtime_dir(), 'clearwire-panel-visibility',
        ]));
        this._rate = label('—');
        this._button.add_child(this._rate);

        const menu = this._button.menu;
        menu.actor.add_style_class_name('clearwire-menu');
        const content = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
        content.add_style_class_name('clearwire-content-item');
        const stack = new St.BoxLayout({ ...vertical, style_class: 'clearwire-stack', x_expand: true });
        content.add_child(stack);
        stack.add_child(label('Live traffic', 'clearwire-heading'));
        const chart = new St.BoxLayout({ ...vertical, style_class: 'clearwire-chart' });
        this._plot = new St.DrawingArea({ style_class: 'clearwire-plot', x_expand: true });
        this._plot.connect('repaint', actor => this._paint(actor));
        chart.add_child(this._plot);
        const axis = new St.BoxLayout();
        const left = label('5 min ago', 'clearwire-axis');
        left.x_expand = true;
        axis.add_child(left);
        axis.add_child(label('Now', 'clearwire-axis'));
        chart.add_child(axis);
        this._status = label('', 'clearwire-axis');
        this._status.hide();
        chart.add_child(this._status);
        stack.add_child(chart);
        this._period = label('This Hour', 'clearwire-heading');
        stack.add_child(this._period);
        this._total = label('', 'clearwire-heading');
        this._total.hide();
        stack.add_child(this._total);
        menu.addMenuItem(content);

        this._totals = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
        this._totals.add_style_class_name('clearwire-totals-item');
        this._sent = label('↗ Sent   —', 'clearwire-sent');
        this._received = label('↙ Received   —', 'clearwire-received');
        this._sent.x_expand = true;
        this._received.x_expand = true;
        this._totals.add_child(this._sent);
        this._totals.add_child(this._received);
        menu.addMenuItem(this._totals);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Open ClearWire', () => this._action('OpenMain'), 'window-symbolic');
        menu.addAction('Settings', () => this._action('OpenSettings'), 'preferences-system-symbolic');
        menu.addAction('Quit ClearWire', () => this._action('Quit'), 'application-exit-symbolic');
        menu.connect('open-state-changed', (_menu, open) => {
            if (open) this._refresh();
        });
        Main.panel.addToStatusArea(this.uuid, this._button);
        this._hideIndicator();
        this._preferenceMonitor = this._preferences.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._preferenceMonitor.connect('changed', () => {
            if (!this._panelEnabled()) this._hideIndicator();
            else this._refresh();
        });
        this._owner = Gio.bus_own_name_on_connection(Gio.DBus.session, HOST,
            Gio.BusNameOwnerFlags.DO_NOT_QUEUE, null, null);
        let initial = true;
        this._serviceMissing = false;
        this._loginReady = sessionInitialized;
        this._watch = Gio.bus_watch_name_on_connection(Gio.DBus.session, SERVICE,
            Gio.BusNameWatcherFlags.NONE, () => {
                initial = false;
                this._serviceMissing = false;
                this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                    this._refresh();
                    return GLib.SOURCE_CONTINUE;
                });
                this._refresh();
            }, () => {
                if (initial) {
                    initial = false;
                    this._serviceMissing = true;
                    if (this._loginReady) this._startPanel();
                }
                this._stopTimer();
                this._hideIndicator();
            });
        if (!sessionInitialized) this._initializeSession();
    }

    _initializeSession() {
        const lifetime = this._lifetime;
        const save = value => this._preferences.replace_contents(new TextEncoder().encode(value),
            null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        try {
            // Reset even when another login kept the user runtime directory alive.
            save('pending');
            const process = Gio.Subprocess.new(['/usr/bin/systemctl', '--user', 'show',
                '--property=LoadState,FragmentPath,UnitFileState', 'traffic-monitor.service'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            process.communicate_utf8_async(null, lifetime, (child, result) => {
                if (lifetime.is_cancelled()) return;
                let enabled = false;
                try {
                    const [, output] = child.communicate_utf8_finish(result);
                    const properties = Object.fromEntries(output.trim().split('\n')
                        .filter(line => line.includes('=')).map(line => line.split('=', 2)));
                    const packaged = properties.LoadState === 'loaded' &&
                        ['/usr/lib/systemd/user/traffic-monitor.service',
                            '/lib/systemd/user/traffic-monitor.service'].includes(properties.FragmentPath);
                    enabled = child.get_successful() && packaged && properties.UnitFileState === 'enabled';
                    // A second login can reuse an already-running user manager.
                    // Reconcile only the packaged unit, using the same service as Settings.
                    if (child.get_successful() && packaged &&
                        ['enabled', 'disabled'].includes(properties.UnitFileState)) {
                        Gio.Subprocess.new(['/usr/bin/systemctl', '--user', '--no-ask-password',
                            enabled ? 'start' : 'stop', 'traffic-monitor.service'], Gio.SubprocessFlags.NONE);
                    }
                } catch (error) {
                    console.error('Could not read ClearWire login startup', error);
                }
                try {
                    const [, contents] = this._preferences.load_contents(null);
                    if (new TextDecoder().decode(contents) === 'pending') save(enabled ? 'on' : 'off');
                    sessionInitialized = true;
                    this._loginReady = true;
                    if (this._serviceMissing) this._startPanel();
                    else this._refresh();
                } catch (error) {
                    console.error('Could not set ClearWire panel visibility', error);
                }
            });
        } catch (error) {
            console.error('Could not initialize ClearWire panel visibility', error);
        }
    }

    _hideIndicator() {
        this._button.container.hide();
        this._button.hide();
        this._button.menu.close();
    }

    _panelEnabled() {
        try {
            const [, contents] = this._preferences.load_contents(null);
            return new TextDecoder().decode(contents).split(/\r?\n/, 1)[0] === 'on';
        } catch (_) {
            return false;
        }
    }

    _startPanel() {
        if (!this._panelEnabled()) return;
        const executable = GLib.find_program_in_path('traffic-monitor-desktop');
        if (!executable) return;
        try {
            Gio.Subprocess.new([executable, '--panel-only'], Gio.SubprocessFlags.NONE);
        } catch (error) {
            console.error('Could not start the ClearWire panel', error);
        }
    }

    _stopTimer() {
        if (this._timer) GLib.Source.remove(this._timer);
        this._timer = 0;
    }

    disable() {
        this._lifetime.cancel();
        this._lifetime = null;
        this._stopTimer();
        this._preferenceMonitor.cancel();
        Gio.bus_unwatch_name(this._watch);
        Gio.bus_unown_name(this._owner);
        this._button.destroy();
        this._button = null;
        this._pending = null;
        this._data = null;
    }

    async _refresh() {
        const lifetime = this._lifetime;
        if (!lifetime) return;
        if (!this._panelEnabled()) {
            this._hideIndicator();
            return;
        }
        if (this._pending) return;
        this._pending = lifetime;
        try {
            const [enabled, rate, scale, anchor, appearance, iface] = await call('GetState', null, lifetime);
            if (lifetime.is_cancelled()) return;
            if (!enabled || !this._panelEnabled()) {
                this._hideIndicator();
                return;
            }
            this._rate.text = rate;
            this._button.show();
            this._button.container.show();
            if (appearance === 'light') this._button.menu.actor.add_style_class_name('clearwire-light');
            else this._button.menu.actor.remove_style_class_name('clearwire-light');
            if (appearance === 'dark') this._button.menu.actor.add_style_class_name('clearwire-dark');
            else this._button.menu.actor.remove_style_class_name('clearwire-dark');
            if (!this._button.menu.isOpen) return;
            const now = Math.floor(Date.now() / 1000);
            const current = calendarStart(scale, now);
            const from = calendarStart(scale, anchor < 0 ? now : anchor);
            const columns = calendarColumns(scale, from);
            const parent = { from, to: columns.at(-1).to };
            const period = calendarLabel(scale, parent, current);
            const periodText = period.startsWith('Last ') ? `${period} · ${localDateLabel(from)}` : period;
            this._period.text = iface ? `${periodText} · ${iface}` : periodText;
            this._total.visible = Boolean(iface);
            const dates = elapsedCalendarColumns(columns, availablePeriod(parent, now))
                .map(({ from, to }) => [from, to]);
            const [end, graph, totals] = await call('ReadOverview', new GLib.Variant('(a(xx))', [dates]), lifetime);
            if (lifetime.is_cancelled() || !this._button.menu.isOpen) return;
            this._data = { end, graph };
            this._bytes = sumBytes(totals.map(([, sent, received]) => ({ sent: sent || null, received: received || null })));
            this._status.text = graph.length ? '' : 'No recent samples';
            this._status.visible = !graph.length;
            this._showTotals();
            this._plot.queue_repaint();
        } catch (_) {
            if (lifetime.is_cancelled()) return;
            this._data = null;
            this._bytes = null;
            this._status.text = 'Traffic unavailable';
            this._status.show();
            this._showTotals();
            this._plot.queue_repaint();
        } finally {
            if (this._pending === lifetime) this._pending = null;
        }
    }

    _showTotals() {
        const { sent = null, received = null } = this._bytes ?? {};
        const format = bytes => bytes === null ? '—' : usageBytes(bytes);
        this._sent.text = `↗ Sent  ${format(sent)}`;
        const total = sent === null || received === null ? null : (BigInt(sent) + BigInt(received)).toString();
        this._total.text = `Total  ${format(total)}`;
        this._received.text = `↙ Received  ${format(received)}`;
        this._totals.accessible_name = `Sent ${exactBytes(sent)}, received ${exactBytes(received)}.`;
    }

    _paint(actor) {
        const cr = actor.get_context();
        try {
            const [width, height] = actor.get_surface_size();
            const middle = height / 2;
            cr.setSourceRGBA(0.52, 0.56, 0.60, 0.5);
            cr.rectangle(0, middle - 0.5, width, 1);
            cr.fill();
            if (!this._data) return;
            const { end, graph } = this._data;
            const peak = Math.max(1, ...graph.flatMap(([, sent, received]) => [Number(sent), Number(received)]));
            const bar = width / buckets;
            for (const [time, sent, received] of graph) {
                const x = (time - (end - buckets * seconds)) / seconds * bar;
                const up = Number(sent) / peak * middle;
                const down = Number(received) / peak * middle;
                cr.setSourceRGB(0.74, 0.46, 0.81);
                cr.rectangle(x, middle - up, bar - 1, up);
                cr.fill();
                cr.setSourceRGB(0.35, 0.65, 0.86);
                cr.rectangle(x, middle, bar - 1, down);
                cr.fill();
            }
        } finally {
            cr.$dispose();
        }
    }

    async _action(method) {
        const lifetime = this._lifetime;
        try {
            let params = null;
            if (method !== 'Quit') {
                const app = Gio.AppInfo.create_from_commandline('traffic-monitor-desktop', 'ClearWire',
                    Gio.AppInfoCreateFlags.SUPPORTS_STARTUP_NOTIFICATION);
                const context = global.create_app_launch_context(global.get_current_time(), -1);
                params = new GLib.Variant('(s)', [context.get_startup_notify_id(app, []) ?? '']);
            }
            await call(method, params, lifetime);
        } catch (_) {
            if (!lifetime.is_cancelled()) Main.notify('ClearWire', 'Could not complete the panel action.');
        }
    }
}
