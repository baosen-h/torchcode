"""Pluggable TorchCode Harness registry for Skill Packs and Project Templates."""

from __future__ import annotations

from typing import Any

SKILL_PLUGINS: list[dict[str, Any]] = [
    {
        "id": "cs336-assignment-splitter",
        "kind": "skill",
        "name": {"zh-CN": "CS336 作业拆题与项目化模板", "en": "CS336 Assignment Splitter"},
        "summary": {
            "zh-CN": "将系统/LLM 课程作业 PDF 拆成独立可测 PyTorch 算子题与本地 WSL2 实验脚本。",
            "en": "Decompose ML systems assignments into standalone PyTorch operator drills plus a runnable WSL2 harness.",
        },
        "target_routes": ["/documents", "/projects"],
        "tags": ["pytorch", "systems", "cs336"],
    },
    {
        "id": "paper-deep-reading",
        "kind": "skill",
        "name": {"zh-CN": "论文精读卡片与批注复盘", "en": "Paper Deep-Reading Card"},
        "summary": {
            "zh-CN": "结合当前页 PDF 涂鸦与笔记，输出简短清晰的核心公式推演、错因纠正与下一步思考。",
            "en": "Synthesize page annotations and sketches into concise derivations, corrections, and next-step prompts.",
        },
        "target_routes": ["/documents"],
        "tags": ["pdf", "reading", "notes"],
    },
    {
        "id": "cuda-nsys-profiler",
        "kind": "skill",
        "name": {"zh-CN": "CUDA / Nsight Systems 性能归因", "en": "CUDA & Nsight Systems Profiler"},
        "summary": {
            "zh-CN": "自动注入 NVTX range、统计 warmup 消融与单步前反向耗时，定位显存与算子瓶颈。",
            "en": "Instrument NVTX ranges, warmup ablations, and forward/backward step timings to isolate GPU bottlenecks.",
        },
        "target_routes": ["/projects", "/problems"],
        "tags": ["cuda", "nsys", "profiling"],
    },
    {
        "id": "pytorch-operator-drill",
        "kind": "skill",
        "name": {"zh-CN": "PyTorch 算子手写训练模板", "en": "PyTorch Operator Drill"},
        "summary": {
            "zh-CN": "按「行为契约 + 可折叠 API 配方 + 边界断言 + 完整对照题解」四层结构生成高质量练习题。",
            "en": "Author operator exercises with behavior contracts, collapsible API recipes, edge-case assertions, and reference solutions.",
        },
        "target_routes": ["/problems", "/study-plans"],
        "tags": ["pytorch", "operators", "pedagogy"],
    },
    {
        "id": "triton-kernel-lab",
        "kind": "skill",
        "name": {"zh-CN": "Triton / 自定义 Kernel 实验套件", "en": "Triton Kernel Lab"},
        "summary": {
            "zh-CN": "面向 GPU block/tile 编程的基准对比模板，自动生成数值等价与吞吐量对比测试。",
            "en": "Benchmark template for GPU tiled kernels with numerical equivalence and throughput comparisons.",
        },
        "target_routes": ["/projects"],
        "tags": ["triton", "gpu", "kernel"],
    },
]

PROJECT_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "pytorch-experiment",
        "kind": "project_template",
        "runtime": "wsl2-uv",
        "name": {"zh-CN": "PyTorch 端到端实验脚手架", "en": "PyTorch End-to-End Experiment"},
        "commands": ["smoke", "test", "full"],
    },
    {
        "id": "systems-profiling",
        "kind": "project_template",
        "runtime": "wsl2-cuda-nsys",
        "name": {"zh-CN": "Nsight Systems / NVTX 剖析脚手架", "en": "Nsight Systems & NVTX Profiling"},
        "commands": ["smoke", "profile", "full"],
    },
    {
        "id": "triton-benchmark",
        "kind": "project_template",
        "runtime": "wsl2-cuda-triton",
        "name": {"zh-CN": "Triton 算子吞吐量基准脚手架", "en": "Triton Kernel Throughput Benchmark"},
        "commands": ["smoke", "bench", "full"],
    },
]


def list_plugins_payload() -> dict[str, Any]:
    return {
        "schema_version": "torchcode-plugins/v1",
        "skills": SKILL_PLUGINS,
        "project_templates": PROJECT_TEMPLATES,
        "companion": {
            "name": "torchcode-local",
            "default_url": "http://127.0.0.1:4190",
            "start_command": "python scripts/torchcode_local.py",
        },
    }
