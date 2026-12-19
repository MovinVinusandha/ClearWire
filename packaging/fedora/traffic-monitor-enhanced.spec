Name:           traffic-monitor-enhanced
Version:        %{clearwire_version}
Release:        %{clearwire_release}%{?dist}
Summary:        ClearWire opt-in eBPF recorder
License:        MIT
URL:            https://github.com/MovinVinusandha/ClearWire
Source0:        %{name}-%{version}.tar.gz
ExclusiveArch:  x86_64

BuildRequires:  cargo
BuildRequires:  clang
BuildRequires:  gcc
BuildRequires:  libbpf-devel
BuildRequires:  pkgconf-pkg-config
BuildRequires:  sqlite-devel
BuildRequires:  systemd-rpm-macros
Requires:       systemd
Requires:       traffic-monitor >= %{version}
Requires:       util-linux
Requires(preun): systemd

%description
An optional TCP and UDP eBPF recorder for ClearWire. An administrator can
enable the systemd service for a specific account. Enhanced and default
recording share the same per-user history database.

%prep
%autosetup

%build
export CARGO_TARGET_DIR="$PWD/target"
cargo build --release --locked --offline
./scripts/build-linux-flow.sh "$PWD/flow"

%install
prefix=%{buildroot}%{_libexecdir}/clearwire-enhanced
install -Dm755 target/release/traffic-monitor "$prefix/traffic-monitor"
install -Dm755 flow/traffic-monitor-flow "$prefix/traffic-monitor-flow"
install -Dm644 flow/collector.bpf.o "$prefix/collector.bpf.o"
install -Dm755 scripts/record-enhanced "$prefix/record-enhanced"
install -d %{buildroot}%{_unitdir}
sed 's|/usr/local/libexec/clearwire/|%{_libexecdir}/clearwire-enhanced/|' \
    systemd/traffic-monitor-enhanced@.service \
    > %{buildroot}%{_unitdir}/traffic-monitor-enhanced@.service

%preun
if [ "$1" -eq 0 ] && [ -d /run/systemd/system ]; then
    systemctl stop 'traffic-monitor-enhanced@*.service'
fi

%files
%license LICENSE
%dir %{_libexecdir}/clearwire-enhanced
%{_libexecdir}/clearwire-enhanced/traffic-monitor
%{_libexecdir}/clearwire-enhanced/traffic-monitor-flow
%{_libexecdir}/clearwire-enhanced/collector.bpf.o
%{_libexecdir}/clearwire-enhanced/record-enhanced
%{_unitdir}/traffic-monitor-enhanced@.service
