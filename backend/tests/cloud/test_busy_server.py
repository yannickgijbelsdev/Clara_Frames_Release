"""The sound processing on a server that has no time for it now and then. Needs PulseAudio and FFmpeg."""
import json
import os
import signal
import subprocess
import sys
import time

import numpy as np

import cloud


def test_a_busy_moment_is_not_heard(tmp_path):
    env = {**os.environ, "HOME": str(tmp_path), "XDG_RUNTIME_DIR": str(tmp_path), "PULSE_SERVER": f"unix:{tmp_path}/socket", "OPENBLAS_NUM_THREADS": "1"}
    quiet = {"env": env, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    device = "--load=module-null-sink sink_name={} format=float32le rate=48000 channels=2"
    started = [subprocess.Popen(["pulseaudio", "-n", "--daemonize=no", "--exit-idle-time=-1", "--use-pid-file=no", "--disable-shm=yes",
                                 device.format("out"), device.format("air"),
                                 f"--load=module-native-protocol-unix socket={tmp_path}/socket auth-anonymous=1"], **quiet)]
    try:
        end = time.monotonic() + 10
        while not (tmp_path / "socket").exists() and time.monotonic() < end:
            time.sleep(0.1)
        processor = subprocess.Popen([sys.executable, "-B", str(cloud.PROCESSING), "out.monitor", "air"], stdin=subprocess.PIPE, **quiet)
        started.append(processor)
        processor.stdin.write(json.dumps({"settings": {"on": True}, "volume": 1}).encode() + b"\n")
        processor.stdin.flush()
        started.append(subprocess.Popen(["ffmpeg", "-v", "error", "-re", "-f", "lavfi", "-i", "sine=440:r=48000,volume=2", "-ac", "2",
                                         "-f", "pulse", "-device", "out", "test"], **quiet))
        time.sleep(3)
        listener = subprocess.Popen(["ffmpeg", "-v", "error", "-f", "pulse", "-i", "air.monitor", "-t", "5", "-ac", "1", "-ar", "48000",
                                     "-f", "f32le", str(tmp_path / "heard")], **quiet)
        started.append(listener)
        while listener.poll() is None:
            time.sleep(0.7)
            processor.send_signal(signal.SIGSTOP)
            time.sleep(0.12)
            processor.send_signal(signal.SIGCONT)
        assert processor.poll() is None
    finally:
        for process in reversed(started):
            process.kill()
            process.wait()
    sound = np.fromfile(tmp_path / "heard", "<f4")[4800:]     # the listener itself starts with a little silence
    assert len(sound) > 4 * 48000 and np.abs(sound).max() > 0.05
    # Every sample of a tone follows from the two before it, unless something is missing in between.
    missed = np.abs(sound[2:] - 2 * np.cos(2 * np.pi * 440 / 48000) * sound[1:-1] + sound[:-2])
    assert missed.max() < 0.01 * np.abs(sound).max()
