(function () {
    var HISTORY_SIZE = 60;
    var COLORS = {
        blue: "rgb(94, 106, 210)",
        blueFill: "rgba(94, 106, 210, 0.1)",
        green: "rgb(52, 211, 153)",
        greenFill: "rgba(52, 211, 153, 0.1)",
        red: "rgb(248, 113, 113)",
        yellow: "rgb(251, 191, 36)",
        orange: "rgb(251, 146, 60)",
        cyan: "rgb(34, 211, 238)",
    };
    var history = {
        cpu: [], ram: [],
        temps: { cpu: [], gpu: [], nvme: [] },
        net: { sent: [], recv: [] },
    };

    var chartDefaults = {
        responsive: true,
        animation: { duration: 250 },
        scales: {
            x: { display: false },
            y: { min: 0, ticks: { color: "#5a5f6a", font: { family: "Inter" } }, grid: { color: "rgba(255,255,255,0.04)" } },
        },
        plugins: { legend: { labels: { color: "#8a8f98", boxWidth: 10, font: { family: "Inter", size: 11 } } } },
        elements: { point: { radius: 0 }, line: { tension: 0.3, borderWidth: 2 } },
    };

    var cpuChart, ramChart, tempChart, netChart;

    function makeChart(id, datasets, yMax) {
        var el = document.getElementById(id);
        if (!el) return null;
        var opts = JSON.parse(JSON.stringify(chartDefaults));
        if (yMax) opts.scales.y.max = yMax;
        return new Chart(el, {
            type: "line",
            data: { labels: new Array(HISTORY_SIZE).fill(""), datasets: datasets },
            options: opts,
        });
    }

    function push(arr, val) {
        arr.push(val);
        if (arr.length > HISTORY_SIZE) arr.shift();
    }

    function updateChart(chart) {
        if (!chart) return;
        var datasets = Array.prototype.slice.call(arguments, 1);
        datasets.forEach(function (data, i) { chart.data.datasets[i].data = data.slice(); });
        chart.data.labels = new Array(Math.max.apply(null, datasets.map(function (d) { return d.length; }))).fill("");
        chart.update("none");
    }

    function pColor(val) {
        if (val < 50) return "#34d399";
        if (val < 80) return "#fbbf24";
        return "#f87171";
    }

    // ── Module interface ──

    window.MonitorModules = window.MonitorModules || {};
    window.MonitorModules.overview = {
        init: function () {
            cpuChart = makeChart("chart-cpu", [
                { label: "CPU %", data: [], borderColor: COLORS.blue, backgroundColor: COLORS.blueFill, fill: true },
            ], 100);
            ramChart = makeChart("chart-ram", [
                { label: "RAM %", data: [], borderColor: COLORS.green, backgroundColor: COLORS.greenFill, fill: true },
            ], 100);
            tempChart = makeChart("chart-temps", [
                { label: "CPU", data: [], borderColor: COLORS.red },
                { label: "GPU", data: [], borderColor: COLORS.yellow },
                { label: "NVMe", data: [], borderColor: COLORS.blue },
            ]);
            netChart = makeChart("chart-network", [
                { label: "Download (KB/s)", data: [], borderColor: COLORS.green },
                { label: "Upload (KB/s)", data: [], borderColor: COLORS.orange },
            ]);
        },

        update: function (data) {
            // CPU
            if (data.cpu) {
                var v = data.cpu.percent_total;
                document.getElementById("cpu-value").textContent = v.toFixed(1) + "%";
                document.getElementById("cpu-value").style.color = pColor(v);
                document.getElementById("cpu-sub").textContent = data.cpu.cores_logical + " threads @ " + data.cpu.freq_mhz + " MHz";
                document.getElementById("cpu-bar").style.width = v + "%";
                document.getElementById("cpu-bar").style.background = pColor(v);
                push(history.cpu, v);
                updateChart(cpuChart, history.cpu);
            }

            // RAM
            if (data.memory) {
                var vm = data.memory.percent;
                document.getElementById("ram-value").textContent = vm.toFixed(1) + "%";
                document.getElementById("ram-value").style.color = pColor(vm);
                document.getElementById("ram-sub").textContent = data.memory.used_gb + " / " + data.memory.total_gb + " GB";
                document.getElementById("ram-bar").style.width = vm + "%";
                document.getElementById("ram-bar").style.background = pColor(vm);
                push(history.ram, vm);
                updateChart(ramChart, history.ram);
            }

            // Temperatures
            if (data.temperatures) {
                push(history.temps.cpu, data.temperatures.cpu != null ? data.temperatures.cpu : null);
                push(history.temps.nvme, data.temperatures.nvme != null ? data.temperatures.nvme : null);
            }

            // GPU
            if (data.gpu !== undefined) {
                if (data.gpu) {
                    document.getElementById("gpu-detail").style.display = "";
                    document.getElementById("gpu-name").textContent = data.gpu.name;
                    document.getElementById("gpu-temp").textContent = (data.gpu.temp_c != null ? data.gpu.temp_c : "--") + "°C";
                    document.getElementById("gpu-util").textContent = (data.gpu.util_percent != null ? data.gpu.util_percent : "--") + "%";
                    document.getElementById("gpu-mem").textContent = (data.gpu.mem_used_mb != null ? data.gpu.mem_used_mb : "--") + " / " + (data.gpu.mem_total_mb != null ? data.gpu.mem_total_mb : "--") + " MB";
                    document.getElementById("gpu-fan").textContent = (data.gpu.fan_percent != null ? data.gpu.fan_percent : "N/A") + "%";
                    document.getElementById("gpu-power").textContent = (data.gpu.power_w != null ? data.gpu.power_w : "N/A") + " W";
                    var pct = data.gpu.util_percent != null ? data.gpu.util_percent : 0;
                    document.getElementById("gpu-value").textContent = pct + "%";
                    document.getElementById("gpu-sub").textContent = data.gpu.name;
                    document.getElementById("gpu-bar").style.width = pct + "%";
                    push(history.temps.gpu, data.gpu.temp_c != null ? data.gpu.temp_c : null);
                } else {
                    document.getElementById("gpu-detail").style.display = "none";
                    document.getElementById("gpu-value").textContent = "N/A";
                    document.getElementById("gpu-sub").textContent = "Não detectada";
                }
            }

            updateChart(tempChart, history.temps.cpu, history.temps.gpu, history.temps.nvme);

            // Network
            if (data.network) {
                push(history.net.sent, Math.round(data.network.bytes_sent_s / 1024));
                push(history.net.recv, Math.round(data.network.bytes_recv_s / 1024));
                updateChart(netChart, history.net.recv, history.net.sent);
            }

            // Disk
            if (data.disk) {
                var root = data.disk.partitions.find(function (p) { return p.mountpoint === "/"; }) || data.disk.partitions[0];
                if (root) {
                    document.getElementById("disk-value").textContent = root.percent + "%";
                    document.getElementById("disk-value").style.color = pColor(root.percent);
                    document.getElementById("disk-sub").textContent = root.used_gb + " / " + root.total_gb + " GB";
                    document.getElementById("disk-bar").style.width = root.percent + "%";
                    document.getElementById("disk-bar").style.background = pColor(root.percent);
                }
            }
        },

        destroy: function () {
            [cpuChart, ramChart, tempChart, netChart].forEach(function (c) { if (c) c.destroy(); });
            cpuChart = ramChart = tempChart = netChart = null;
            history.cpu = []; history.ram = [];
            history.temps = { cpu: [], gpu: [], nvme: [] };
            history.net = { sent: [], recv: [] };
        }
    };
})();
