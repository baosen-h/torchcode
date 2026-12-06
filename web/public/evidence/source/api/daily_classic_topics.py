"""Select novel classic coverage across editions, with explicit revisit objectives."""
from difflib import SequenceMatcher
import re
from urllib.parse import urlsplit


REVISIT_FOCUSES = {
    'resnet': [
        ('projection-shortcuts', 'ResNet：投影捷径与形状对齐', 'ResNet: Projection Shortcuts and Shape Alignment',
         'Compare identity and 1x1 projection shortcuts when spatial resolution or channel count changes. Work through compatible tensor shapes and projection parameter cost, rather than repeating scalar residual addition.'),
        ('bottleneck-cost', 'ResNet：瓶颈块的参数与计算取舍', 'ResNet: Bottleneck Block Parameter Tradeoffs',
         'Derive the 1x1-3x3-1x1 bottleneck parameter count versus a plain 3x3 block using explicit channel dimensions.'),
        ('identity-gradient', 'ResNet：恒等路径的梯度推导', 'ResNet: Deriving Gradients Through Identity Paths',
         'Derive the identity term in the local Jacobian and distinguish optimization benefits from a universal guarantee against vanishing gradients.')],
    'transformer': [
        ('mask-contract', 'Transformer：因果掩码的边界与约定', 'Transformer: Causal Mask Boundaries',
         'Work through which queries can see which keys, including padding and causal constraints; do not repeat a general attention overview.'),
        ('attention-scaling', 'Transformer：缩放点积与数值稳定性', 'Transformer: Scaled Dot Products and Stability',
         'Explain the square-root dimension scaling, logits and a hand-calculated stable softmax example.'),
        ('multihead-shapes', 'Transformer：多头拆分与投影维度的张量契约', 'Transformer: Multi-Head Splitting and Projection Contracts',
         'Trace Q/K/V head reshaping, per-head dimension d_k = d_model / h, and output concatenation parameter cost.'),
        ('kv-cache-budget', 'Transformer：自回归解码中的 KV Cache 显存计算', 'Transformer: Autoregressive KV Cache Memory Accounting',
         'Calculate exact KV cache elements per token across layers, heads, precision bytes, and sequence length.')],
    'unet': [
        ('crop-alignment', 'U-Net：有效卷积后的裁剪与对齐', 'U-Net: Cropping and Alignment After Valid Convolutions',
         'Track spatial dimensions through valid convolutions and explain why encoder features must be cropped before skip concatenation.'),
        ('concatenation-contract', 'U-Net：拼接通道与融合卷积', 'U-Net: Channel Concatenation and Fusion',
         'Calculate concatenated channel dimensions and fusion convolution parameters; distinguish concatenation from residual addition.'),
        ('receptive-field-depth', 'U-Net：下采样层数与瓶颈感受野尺寸推导', 'U-Net: Effective Receptive Field Growth Across Encoder Stages',
         'Calculate exact receptive field size and stride accumulation across stacked 3x3 convolutions and 2x2 max-pooling stages.')],
    'vit': [
        ('resolution-cost', 'ViT：分辨率、图块与注意力代价', 'ViT: Resolution, Patch Size and Attention Cost',
         'Compare the token-count and attention-matrix growth under changes in resolution and patch size using explicit divisibility assumptions.'),
        ('position-information', 'ViT：位置编码与图块顺序', 'ViT: Position Encodings and Patch Order',
         'Explain permutation effects and why position information matters; distinguish classification-token behavior from patch geometry.'),
        ('pos-embed-interpolation', 'ViT：更高分辨率微调时的二维位置编码网格插值', 'ViT: 2D Grid Interpolation of Positional Embeddings at New Resolutions',
         'Separate the [CLS] token embedding from the HxW patch grid and map coordinates when resizing patch grids for higher-res inputs.')],
    'backprop': [
        ('chain-rule-fanout', '反向传播：多分支节点的梯度累加规则', 'Backpropagation: Gradient Accumulation at Fan-Out Nodes',
         'Derive why a value consumed by multiple downstream operations sums incoming upstream gradients rather than overwriting them.'),
        ('activation-memory', '反向传播：前向缓存与显存占用核算', 'Backpropagation: Saved Activations and Memory Footprint',
         'Compare which forward intermediate tensors must be stored for backward passes across linear, ReLU, and elementwise operations.')],
    'bert': [
        ('mask-80-10-10', 'BERT：80/10/10 掩码替换策略的分布对齐', 'BERT: The 80/10/10 Masking Schedule and Pretrain-Finetune Gap',
         'Calculate expected masked, random, and unchanged token counts and why not replacing 100% with [MASK] stabilizes downstream representations.'),
        ('segment-embeddings', 'BERT：句对拼接、段落向量与最大长度截断', 'BERT: Token Type Segments and Pair Truncation Rules',
         'Trace special token offsets ([CLS], [SEP]), segment IDs, and balanced truncation when a sentence pair exceeds max sequence length.')],
    'adam': [
        ('bias-correction', 'Adam：早期步数的偏差修正推导', 'Adam: Bias Correction in Early Training Steps',
         'Compute m_hat and v_hat at step t=1 and t=2 when beta1=0.9, beta2=0.999 to show why zero-initialized moments underestimate scale.'),
        ('effective-step-bound', 'Adam：自适应步长上界与尺度不变性', 'Adam: Scale Invariance and Effective Step-Size Bounds',
         'Show how multiplying all gradients by a positive constant leaves the un-epsiloned Adam update direction and magnitude nearly invariant.')],
    'dropout': [
        ('inverted-scaling', 'Dropout：训练期反向缩放与推理一致期望', 'Dropout: Inverted Scaling for Inference Expectation Parity',
         'Derive why dividing surviving activations by (1 - p) during training preserves expected pre-activation values without changing inference weights.'),
        ('variance-shift', 'Dropout：方差放大与激活分布变化', 'Dropout: Variance Amplification Under Bernoullli Masks',
         'Compute the exact post-mask activation variance as a function of drop probability p and explain interaction with normalization layers.')],
    'git': [
        ('content-addressing', 'Git：Blob/Tree/Commit 内容寻址与去重机制', 'Git: Content-Addressable Objects and Tree Deduplication',
         'Trace how identical file bytes across directories share one blob hash while commit objects store parent pointers and root tree hashes.'),
        ('three-way-merge', 'Git：最近公共祖先与三方合并判定', 'Git: Merge Base Selection and Three-Way Merge Resolution',
         'Determine merge outcomes from base, ours, and theirs states, distinguishing clean fast-forward/auto-merge cases from conflicts.')],
    'sqlite': [
        ('wal-checkpoints', 'SQLite：WAL 预写日志与读者快照隔离', 'SQLite: WAL Frames, End Marks, and Reader Snapshots',
         'Trace how concurrent readers pin a WAL end-mark while writers append frames and why long readers block full checkpoint truncation.'),
        ('covering-index', 'SQLite：B-Tree 覆盖索引与回表 I/O 成本', 'SQLite: Covering Indexes vs Rowid Table Lookups',
         'Compare page reads when a secondary B-Tree index contains all projected columns versus performing secondary-to-primary rowid lookups.')],
    'mapreduce': [
        ('combiner-associativity', 'MapReduce：Combiner 的结合律前提与均值陷阱', 'MapReduce: Combiner Associativity and the Average Trap',
         'Show numerically why applying a local mean combiner yields wrong global averages whereas passing (sum, count) pairs stays exact.'),
        ('partition-skew', 'MapReduce：哈希分区倾斜与尾部延迟估算', 'MapReduce: Key Skew Across Reducers and Straggler Cost',
         'Calculate reducer load imbalance when hot keys hash to one partition and how salting keys redistributes partial aggregation.')],
    'lstm': [
        ('cell-highway', 'LSTM：细胞状态线性通道与遗忘门梯度', 'LSTM: Additive Cell State Updates and Forget-Gate Gradient Flow',
         'Compute the partial derivative dc_t / dc_{t-1} and show how forget-gate values control gradient retention across timesteps.'),
        ('gate-parameters', 'LSTM：四门合并矩阵的参数量与维度核算', 'LSTM: Parameter Count Across Input, Forget, Cell, and Output Gates',
         'Derive the exact parameter count 4 * h * (d + h + 1) from input size d and hidden width h and compare to a vanilla RNN.')],
    'clip': [
        ('symmetric-infonce', 'CLIP：批内对称对比损失与温度缩放', 'CLIP: Symmetric In-Batch InfoNCE and Temperature Scaling',
         'Compute the N x N cosine similarity matrix, row/column cross-entropy symmetry, and how learnable logit temperature sharpens distributions.'),
        ('zero-shot-prompts', 'CLIP：零样本分类的文本原型构建与余弦匹配', 'CLIP: Zero-Shot Classification via Text Prototype Embeddings',
         'Trace L2-normalized image and class-prompt dot products and why prompt ensembling averages normalized text vectors.')],
    'lora': [
        ('rank-parameter-savings', 'LoRA：低秩分解参数量与缩放系数 alpha/r', 'LoRA: Rank Parameter Budget and Alpha-Over-Rank Scaling',
         'Compute trainable parameters r*(d_in + d_out) versus full fine-tuning d_in*d_out and why zero-initializing B starts at the pretrained model.'),
        ('adapter-merge', 'LoRA：推理期权重合并与零额外延迟契约', 'LoRA: Folding Low-Rank Deltas Into Base Weights at Inference',
         'Verify W_merged = W_0 + (alpha / r) * B @ A numerically and compute when unmerged multi-tenant adapters beat merged weights.')],
    'flashattention': [
        ('online-softmax', 'FlashAttention：分块在线 Softmax 的最大值重标定', 'FlashAttention: Online Softmax Running Max Rescaling',
         'Walk through two key-value blocks updating running max m_i, denominator l_i, and rescaled accumulator O_i without materializing full S.'),
        ('sram-hbm-io', 'FlashAttention：HBM 读写字节数与分块大小约束', 'FlashAttention: HBM IO Complexity vs On-Chip SRAM Capacity',
         'Compare standard O(N^2) HBM transfers against tiled O(N^2 * d^2 / M) transfers under a fixed SRAM budget M.')],
    'rag': [
        ('chunk-overlap-recall', 'RAG：文档分块大小、重叠窗口与上下文预算', 'RAG: Chunk Size, Overlap Windows, and Context Token Budgets',
         'Compute chunk counts, boundary coverage, and token budget trade-offs when sliding fixed-size windows with overlap.'),
        ('reciprocal-rank-fusion', 'RAG：稠密检索与词法检索的倒数排名融合', 'RAG: Combining Lexical and Dense Rankings via RRF',
         'Calculate Reciprocal Rank Fusion scores 1 / (k + rank) across two rankers and resolve ties deterministically.')],
    'lsp': [
        ('utf16-offsets', 'LSP：文档行列号与 UTF-16 代码单元偏移换算', 'LSP: Line/Character Positions and UTF-16 Code Unit Offsets',
         'Convert byte/codepoint indices containing ASCII, CJK, and emoji into LSP UTF-16 character offsets without misaligning edits.'),
        ('incremental-sync', 'LSP：增量文本变更的版本号与区间应用', 'LSP: Versioned Incremental Text Document Edits',
         'Apply ordered range replacements to document buffers and verify why out-of-order versions must be rejected.')],
    'react': [
        ('keyed-reconciliation', 'React：列表 Key 复用与状态错位分析', 'React: Keyed List Reconciliation and State Preservation',
         'Trace element reuse when prepending or reordering list items with stable IDs versus array index keys.'),
        ('batching-snapshots', 'React：单次渲染内的状态快照与函数式更新', 'React: State Snapshots vs Functional Updater Queues',
         'Compare three sequential setCount(count + 1) calls versus setCount(c => c + 1) within a single batched event.')],
    'raft': [
        ('quorum-intersection', 'Raft：多数派交集与选举限制安全性', 'Raft: Quorum Intersection and Log Up-to-Date Election Rules',
         'Prove with cluster size N that any two majorities share at least one node and test candidate log freshness by (lastTerm, lastIndex).'),
        ('commit-current-term', 'Raft：为何领导者不能直接提交旧任期日志', 'Raft: The Figure-8 Hazard and Current-Term Commit Rule',
         'Trace why a leader only commits entries from its own term directly, committing earlier entries indirectly once a current-term entry replicates.'),
        ('joint-consensus', 'Raft：联合一致（C_old,new）下的双多数派切换', 'Raft: Joint Consensus Overlapping Quorums During Membership Change',
         'Verify why committing under both old and new majorities prevents split-brain during cluster reconfiguration.')],
    'kubernetes': [
        ('rolling-surge-unavailable', 'Kubernetes：滚动更新 maxSurge 与 maxUnavailable 计算', 'Kubernetes: Rolling Update Surge and Unavailable Bounds',
         'Calculate exact maximum created pods and minimum available pods across replica counts during a Deployment rollout.'),
        ('resource-qos-classes', 'Kubernetes：Requests/Limits 与 Pod QoS 等级判定', 'Kubernetes: Deriving Guaranteed, Burstable, and BestEffort QoS',
         'Classify multi-container pods into QoS tiers from CPU and memory requests/limits and determine eviction order under pressure.')],
    'docker': [
        ('layer-cache-invalidation', 'Docker：镜像分层哈希与构建缓存失效链', 'Docker: Layer Cache Invalidation and Instruction Ordering',
         'Determine which Dockerfile steps rebuild when a source file versus dependency manifest changes, and compute reused layer bytes.'),
        ('overlayfs-copyup', 'Docker：OverlayFS 联合挂载与写时复制开销', 'Docker: OverlayFS Lower/Upper Layers and Copy-Up Semantics',
         'Resolve file reads, edits, and whiteout deletions across read-only lower layers and the writable upper layer.')],
    'typescript': [
        ('structural-subtyping', 'TypeScript：结构类型兼容与多余属性检查', 'TypeScript: Structural Compatibility vs Excess Property Checks',
         'Distinguish when an object with extra fields is accepted via variable indirection versus rejected as a fresh object literal.'),
        ('discriminated-exhaustiveness', 'TypeScript：可辨识联合类型的完备性收窄', 'TypeScript: Discriminated Union Narrowing and Never Checks',
         'Track remaining union tag variants through control-flow guards to detect unhandled branches at compile time.')],
    'word2vec': [
        ('negative-sampling', 'Word2Vec：负采样与 0.75 次幂噪声分布', 'Word2Vec: Negative Sampling and the Unigram^0.75 Distribution',
         'Compute how raising unigram counts to 0.75 boosts rare-word sampling probabilities and slashes per-step softmax cost from O(|V|) to O(k).'),
        ('skipgram-windows', 'Word2Vec：动态上下文窗口与训练样本对生成', 'Word2Vec: Center-Context Pair Generation Under Window Bounds',
         'Enumerate valid (center, context) pairs near sentence boundaries and calculate pair counts for a given window radius.')],
    'bpe': [
        ('greedy-merge-order', 'BPE：按词表合并优先级执行确定性分词', 'BPE: Applying Ranked Merge Rules Deterministically',
         'Execute step-by-step subword merges following lowest merge rank first and verify why rank order differs from left-to-right scanning.'),
        ('vocab-compression', 'BPE：合并次数、词表规模与平均词元长度权衡', 'BPE: Vocabulary Size vs Sequence Length Compression',
         'Compute token count reduction and frequency table updates across sequential bigram merges on a toy corpus.')],
    'dqn': [
        ('target-network-lag', 'DQN：目标网络冻结与贝尔曼目标稳定性', 'DQN: Target Network Updates and Bellman Target Calculation',
         'Compute TD targets r + gamma * max Q_target(s\', a\') for terminal and non-terminal transitions without moving target feedback.'),
        ('epsilon-decay-replay', 'DQN：经验回放环形缓冲与探索率退火', 'DQN: Replay Buffer Eviction and Linear Epsilon Decay',
         'Track circular buffer overwrite indices and compute clamped linear epsilon values across training steps.')],
    'diffusion': [
        ('closed-form-forward', '扩散模型：前向加噪的闭式累积系数 alpha_bar', 'Diffusion: Closed-Form Forward Noise Schedule via Alpha-Bar',
         'Compute cumulative signal retention alpha_bar_t = prod(1 - beta_i) and verify signal-to-noise ratio decay across timesteps.'),
        ('snr-weighting', '扩散模型：不同时间步的噪声预测损失权重', 'Diffusion: Signal-to-Noise Ratio Across Noise Schedules',
         'Compare linear and cosine beta schedules in terms of log-SNR at early, mid, and late timesteps.')],
    'lsm': [
        ('write-amplification', 'LSM-Tree：层级压实（Leveled Compaction）的写放大核算', 'LSM-Tree: Leveled Compaction Write and Space Amplification',
         'Calculate total bytes rewritten across L0->Lk tiers with fanout ratio T and compare against size-tiered compaction.'),
        ('read-path-bloom', 'LSM-Tree：读路径检索顺序与布隆过滤器剪枝', 'LSM-Tree: Memtable-to-SSTable Read Lookup and Tombstones',
         'Resolve the newest value or tombstone deletion across memtable and ordered SSTable levels while counting skipped tables.')],
    'http2': [
        ('flow-control-windows', 'HTTP/2：连接级与流级流量控制窗口扣减', 'HTTP/2: Connection and Per-Stream Flow Control Windows',
         'Track DATA frame window decrements and WINDOW_UPDATE increments across concurrent streams without violating either limit.'),
        ('hpack-dynamic-table', 'HTTP/2：HPACK 动态头表容量淘汰与索引', 'HTTP/2: HPACK Dynamic Header Table Eviction Accounting',
         'Compute RFC 7541 entry size (name_bytes + value_bytes + 32) and evict oldest entries when enforcing max dynamic table size.')],
    'wasm': [
        ('linear-memory-bounds', 'WebAssembly：线性内存页对齐与越界陷阱判定', 'WebAssembly: 64 KiB Linear Memory Pages and Bounds Checks',
         'Validate memory.grow page increments and exact offset + width <= pages * 65536 load/store bounds.')],
    'python': [
        ('generator-pipeline', 'Python 生成器：惰性流水线与峰值内存边界', 'Python Generators: Lazy Pipeline Memory vs Eager Lists',
         'Compare peak live items between chained eager list transformations and streaming generator stages with early short-circuiting.')],
    'rust': [
        ('borrow-aliasing', 'Rust：可变借用独占性与不可变共享规则校验', 'Rust: Shared vs Mutable Borrow Aliasing Conflict Rules',
         'Determine whether overlapping active read/write borrows on a binding are valid or rejected by the borrow checker.')],
    'grpc': [
        ('deadline-propagation', 'gRPC：跨跳调用链的截止时间衰减与超时传播', 'gRPC: Deadline Propagation Across Multi-Hop Microservices',
         'Compute remaining budget across nested RPC hops subtracting local processing and network RTT and cancelling expired downstream calls.')],
    'hnsw': [
        ('layer-probability', 'HNSW：指数衰减多层分配与高层度数预算', 'HNSW: Exponential Level Assignment and M_max Degree Caps',
         'Compute expected node counts per layer using m_L = 1 / ln(M) and check bidirectional edge pruning at layer 0 vs upper layers.'),
        ('ef-search-queue', 'HNSW：贪心束搜索与候选集大小 efSearch 权衡', 'HNSW: Beam Search Candidate Queue and Stopping Criterion',
         'Simulate greedy best-first expansion maintaining bounded candidate and result sets of size ef until the closest candidate beats no worst result.')],
    'distillation': [
        ('temperature-softmax', '知识蒸馏：温度 T 软化概率分布与 T^2 梯度缩放', 'Knowledge Distillation: Softmax Temperature and T^2 Gradient Scaling',
         'Compute softened teacher probabilities at T=1 vs T=4 and explain why multiplying KL loss by T^2 preserves gradient magnitude.')],
    'batchnorm': [
        ('running-stats-ema', 'BatchNorm：训练批统计与推理滑动均值方差更新', 'BatchNorm: Training Batch Statistics vs Inference Running EMA',
         'Compute normalized outputs using batch mean/var and update running estimates with momentum, contrasting eval-mode determinism.')],
    'neural-scaling': [
        ('isoflop-allocation', '缩放定律：固定算力预算下的参数量与数据量配比', 'Scaling Laws: Compute-Optimal Parameter and Token Tradeoffs',
         'Evaluate C ≈ 6 * N * D across candidate model sizes to find feasible token budgets under fixed FLOPs.')],
    'unicode': [
        ('utf8-byte-length', 'UTF-8：码点范围、前缀位与多字节序列长度判定', 'UTF-8: Codepoint Ranges, Leading Bits, and Overlong Rejection',
         'Map Unicode codepoints to 1–4 byte UTF-8 encodings and detect invalid overlong or surrogate byte sequences.')],
    'asyncio': [
        ('cooperative-starvation', 'Asyncio：协作式事件循环与阻塞调用引起的饥饿延迟', 'Asyncio: Cooperative Scheduling and Blocking Task Latency',
         'Simulate ready-queue task turns to calculate tail wait time when one coroutine hogs CPU without yielding await points.')],
    'layernorm': [
        ('pre-vs-post-norm', 'LayerNorm：Pre-Norm 与 Post-Norm 残差流尺度对比', 'LayerNorm: Pre-Norm vs Post-Norm Residual Signal Scaling',
         'Trace activation magnitudes across stacked residual blocks under Pre-LN and Post-LN configurations.')],
    'rmsnorm': [
        ('rms-vs-layernorm-ops', 'RMSNorm：省去均值中心化后的算子开销与数值特性', 'RMSNorm: Dropping Mean Centering and Per-Token Scaling',
         'Compute RMSNorm outputs with epsilon and compare memory passes and arithmetic operations against full LayerNorm.')],
    'rope': [
        ('relative-dot-invariance', 'RoPE：二维旋转如何使点积仅依赖相对位置差', 'RoPE: Why 2D Complex Rotation Makes Dot Products Relative',
         'Verify numerically for positions m and n that <R_m q, R_n k> depends only on (m - n) across paired dimensions.')],
    'gqa': [
        ('kv-group-ratio', 'GQA：查询头分组映射与 KV 带宽缩减比例', 'GQA: Query-to-KV Head Ratios and Memory Bandwidth Savings',
         'Calculate KV cache bytes and arithmetic intensity across MHA, GQA, and MQA for a fixed query head count.')],
    'pagedattention': [
        ('block-table-fragmentation', 'PagedAttention：物理块表映射与内部碎片率核算', 'PagedAttention: Block Table Mapping and Internal Fragmentation',
         'Calculate allocated physical KV blocks, wasted tail slots, and copy-on-write shared prefix savings across concurrent sequences.')],
    'speculative-decoding': [
        ('rejection-sampling-exactness', '投机解码：接受概率 min(1, p/q) 与残差重采样', 'Speculative Decoding: Acceptance Ratios and Residual Distribution',
         'Compute token acceptance probabilities from draft q and target p distributions and verify the adjusted residual distribution.')],
    'moe': [
        ('capacity-factor-drop', 'MoE：专家容量因子与 Token 丢弃率计算', 'MoE: Expert Capacity Factor and Overflow Token Routing',
         'Route top-1/top-2 tokens to experts with fixed capacity per batch and compute dropped tokens and load-balance loss.')],
    'dpo': [
        ('implicit-reward-margin', 'DPO：隐式奖励差值与参考策略 KL 锚定', 'DPO: Implicit Reward Margins From Policy Log-Prob Ratios',
         'Compute beta * (log pi/pi_ref(y_w) - log pi/pi_ref(y_l)) and verify how larger margins reduce logistic loss.')],
    'ppo': [
        ('clipped-surrogate', 'PPO：策略比率裁剪区间的单边悲观界', 'PPO: Clipped Surrogate Objective Under Positive vs Negative Advantage',
         'Evaluate min(r * A, clip(r, 1-eps, 1+eps) * A) across positive and negative advantages to see when gradients zero out.')],
    'adamw': [
        ('decoupled-decay', 'AdamW：解耦权重衰减与 L2 正则在自适应步长下的差异', 'AdamW: Decoupled Weight Decay vs L2 Regularization in Adam',
         'Compare one parameter update step under L2-in-gradient Adam versus decoupled AdamW when gradient variance is large vs small.')],
    'swiglu': [
        ('parameter-matched-ffn', 'SwiGLU：三矩阵门控与 8/3 倍隐藏维度的等参对齐', 'SwiGLU: Matching Two-Matrix FFN Parameters via 2/3 Hidden Width',
         'Derive why a 3-matrix gated FFN sets intermediate width near 8/3 * d_model (rounded to multiples of 64/128) to match a 4 * d_model MLP.')],
    'zero': [
        ('stage-memory-formula', 'ZeRO：Stage 1/2/3 在 N 卡下的单卡显存切分公式', 'ZeRO: Per-GPU Memory Footprint Across Stages 1, 2, and 3',
         'Compute optimizer state, gradient, and parameter memory bytes per GPU as data-parallel degree N scales from 1 to 64.')],
    'megatron': [
        ('column-row-allreduce', 'Megatron-LM：列并行接行并行的单次 All-Reduce 消除', 'Megatron-LM: Pairing Column and Row Parallel Linear Layers',
         'Trace matrix partition shapes for Y = GeLU(X A) B across P GPUs and count why only one All-Reduce is needed in forward.')],
    'activation-checkpointing': [
        ('sqrt-memory-segments', '梯度检查点：按 sqrt(L) 分段时的显存与重算次数', 'Gradient Checkpointing: Sqrt(L) Segmentation Memory vs Recompute',
         'Calculate peak stored layer activations and extra forward layer evaluations for L layers split into k checkpoint segments.')],
    'vae': [
        ('kl-closed-form', 'VAE：对角高斯先验 KL 散度与重参数化采样', 'VAE: Diagonal Gaussian KL Divergence and Reparameterization',
         'Compute the analytical KL term -0.5 * sum(1 + log_var - mu^2 - exp(log_var)) and verify zero KL at standard normal.')],
    'bm25': [
        ('tf-saturation-k1-b', 'BM25：词频饱和参数 k1 与文档长度归一化 b', 'BM25: Term Frequency Saturation and Length Normalization',
         'Score candidate documents using exact BM25 weights to show diminishing returns from repeating a term versus matching a new query term.')],
    'paxos': [
        ('promise-highest-accepted', 'Paxos：Prepare/Promise 阶段为何必须采纳最高编号已接受值', 'Paxos: Adopting the Highest-Numbered Accepted Proposal Value',
         'Simulate a proposer receiving a quorum of Promise replies and selecting the mandatory value to preserve consensus safety.')],
    'dynamo': [
        ('quorum-r-w-n', 'Dynamo：R + W > N 读写法定数与向量时钟冲突检测', 'Dynamo: Sloppy Quorums and Vector Clock Concurrent Branch Detection',
         'Compare two vector clocks to decide ancestor, descendant, or concurrent conflict requiring sibling reconciliation.')],
    'bloom-filter': [
        ('optimal-hash-count', '布隆过滤器：最优哈希数 k 与误报率上界估算', 'Bloom Filter: Bit Array Sizing, Hash Count, and False Positives',
         'Simulate setting k bit positions per key, querying membership, and verifying zero false negatives alongside non-zero false positives.')],
    'consistent-hashing': [
        ('vnode-rebalance', '一致性哈希：虚拟节点与节点增删时的键迁移比例', 'Consistent Hashing: Virtual Nodes and Key Movement on Node Join',
         'Assign keys clockwise on a hash ring and measure exact key remapping fraction when one physical server joins or leaves.')],
    'crdt': [
        ('gcounter-pncounter-merge', 'CRDT：G-Counter 与 PN-Counter 的半格合并幂等性', 'CRDT: Join-Semilattice Merging for Replicated Counters',
         'Merge divergent replica state vectors via elementwise max and verify commutativity, associativity, and idempotence.')],
    'mvcc': [
        ('snapshot-write-skew', 'MVCC：快照隔离的行可见性判定与写偏斜异常', 'MVCC: Snapshot Visibility Rules and Write Skew Detection',
         'Determine which row versions a transaction snapshot sees based on (xmin, xmax, active_txns) and detect write-skew conflicts.')],
    'tcp-congestion': [
        ('aimd-ssthresh', 'TCP 拥塞控制：慢启动、拥塞避免与丢包后 ssthresh 折半', 'TCP Congestion Control: Slow Start, AIMD, and Loss Recovery',
         'Simulate cwnd and ssthresh across RTT rounds with ACK growth, triple-duplicate-ACK fast recovery, and timeout resets.')],
    'quic': [
        ('independent-stream-delivery', 'QUIC：独立流交付如何消除传输层队头阻塞', 'QUIC: Independent Stream Delivery vs TCP Head-of-Line Blocking',
         'Compare deliverable bytes on streams A and B when one packet carrying stream A is lost under TCP vs QUIC multiplexing.')],
    'alibi': [
        ('slope-geometric-decay', 'ALiBi：各注意力头的几何衰减斜率与外推偏置', 'ALiBi: Geometric Head Slopes and Linear Distance Penalties',
         'Compute per-head slopes m_h = 2^(-8*h/H) and additive attention bias matrices for arbitrary relative distances.')],
    'chinchilla': [
        ('token-per-param-ratio', 'Chinchilla：20 倍参数量的词元配比与欠训练诊断', 'Chinchilla: The 20 Tokens-Per-Parameter Rule and Undertraining',
         'Compare FLOP-matched dense models to detect whether a training run is over-parameterized or data-bottlenecked.')],
    'qlora': [
        ('nf4-double-quant', 'QLoRA：NF4 分位数量化与双重量化内存核算', 'QLoRA: NormalFloat4 Quantiles and Double Quantization Overhead',
         'Compute weight plus quantization-constant bytes per parameter under FP16, blockwise NF4, and double-quantized NF4.')],
    'gptq': [
        ('cholesky-error-feedback', 'GPTQ：逐列量化误差向未量化权重的海森补偿', 'GPTQ: Sequential Column Quantization and Inverse-Hessian Updates',
         'Apply one-step error compensation to remaining weights using a small positive-definite Hessian inverse.')],
    'awq': [
        ('salient-channel-scaling', 'AWQ：基于激活幅值的显著权重通道等价缩放', 'AWQ: Activation-Aware Channel Scaling Before 4-Bit Rounding',
         'Show numerically why scaling salient weight channels up by s and dividing activations by s cuts rounding error without changing exact products.')],
    'mamba': [
        ('selective-discretization', 'Mamba：输入相关的步长离散化与选择性遗忘', 'Mamba: Input-Dependent Step Size Discretization in State Spaces',
         'Trace how varying delta_t gates state retention versus new input injection across a scalar recurrence.')],
    'gan': [
        ('optimal-discriminator', 'GAN：固定生成器下的最优判别器与 JS 散度', 'GAN: Bayes-Optimal Discriminator and Jensen-Shannon Divergence',
         'Compute D*(x) = p_data(x) / (p_data(x) + p_g(x)) on discrete bins and verify gradient saturation when supports do not overlap.')],
    'simclr': [
        ('nt-xent-batch-scaling', 'SimCLR：批大小与温度对负样本对比梯度的影响', 'SimCLR: NT-Xent Positive-Pair Logits and Negative Pool Size',
         'Compute NT-Xent loss across 2N augmented views masking out self-similarity on the diagonal.')],
    'mae': [
        ('asymmetric-encoder-cost', 'MAE：75% 掩码率带来的编码器二次计算缩减', 'MAE: Asymmetric Visible-Patch Encoding and FLOP Savings',
         'Compare self-attention complexity when the encoder processes only (1 - mask_ratio) visible patches versus full patch sequences.')],
    'ddim': [
        ('strided-trajectory', 'DDIM：跳步非马尔可夫采样与确定性潜空间反演', 'DDIM: Subsequence Strided Updates When Sigma Equals Zero',
         'Execute a deterministic DDIM update step from x_t to x_{t-k} given predicted noise epsilon_theta and alpha_bar values.')],
    'cfg': [
        ('guidance-scale-tradeoff', 'CFG：引导系数 w 对条件信号放大与范数偏移的作用', 'Classifier-Free Guidance: Guidance Weight Extrapolation Math',
         'Compute guided predictions eps_u + w * (eps_c - eps_u) for w=0, 1, and 7.5 and observe signal amplification vs variance growth.')],
    'react-agent': [
        ('thought-action-loop-budget', 'ReAct：推理-行动-观察循环与步骤预算终止', 'ReAct: Grounding Trace Steps and Bounded Tool Loops',
         'Simulate an agent state machine enforcing max step budgets, observation grounding, and deterministic termination.')],
    'cot': [
        ('self-consistency-voting', '思维链：多路径采样与自一致性多数投票', 'Chain-of-Thought: Self-Consistency Marginalization Over Paths',
         'Aggregate final answers across sampled reasoning traces, measuring agreement margin and tie-breaking rules.')],
    'dpr': [
        ('in-batch-negatives', 'DPR：批内负样本矩阵与难负例对比采样', 'DPR: In-Batch Negative Passage Scoring Matrices',
         'Compute the B x B query-passage similarity matrix and cross-entropy targets for positive diagonal pairs.')],
    'colbert': [
        ('maxsim-late-interaction', 'ColBERT：词元级 MaxSim 延迟交互打分计算', 'ColBERT: Token-Level MaxSim Scoring Between Query and Document',
         'Compute sum_i max_j <q_i, d_j> over small normalized query and document token matrices and contrast with single-vector dot product.')],
    'spanner': [
        ('truetime-commit-wait', 'Spanner：TrueTime 不确定区间与 Commit-Wait 外部一致性', 'Spanner: Commit-Wait Under Clock Uncertainty Bounds',
         'Compute the minimum commit-wait duration after picking timestamp s = TT.now().latest to guarantee real-time linearizability.')],
    'bigtable': [
        ('tablet-split-compaction', 'Bigtable：Tablet 键范围分裂与 Major/Minor Compaction', 'Bigtable: Lexicographic Tablet Splits and SSTable Merging',
         'Determine split boundaries by byte size across sorted row keys and trace minor vs major compaction tombstone reclamation.')],
    'chubby': [
        ('fencing-tokens', 'Chubby：租约过期与单调递增 Fencing Token 防脑裂', 'Chubby: Lease Expiry and Monotonic Fencing Tokens',
         'Verify how a storage server rejects stale writes carrying an older sequencer token after a client GC pause.')],
    'kafka': [
        ('consumer-group-rebalance', 'Kafka：分区分配、消费者组再均衡与提交偏移量', 'Kafka: Partition-to-Consumer Assignment and Lag Calculation',
         'Assign P partitions across C consumers deterministically and compute per-partition consumer lag from log-end and committed offsets.')],
    'bplus-tree': [
        ('internal-leaf-fanout', 'B+ 树：页大小、键宽与树高扇出计算', 'B+ Tree: Page Fanout, Tree Height, and Leaf Split Thresholds',
         'Calculate maximum internal-node fanout and tree height for a given page size, key width, and pointer width.')],
    'aries': [
        ('analysis-redo-undo-lsn', 'ARIES：分析-重做-撤销三阶段与 PageLSN 幂等性', 'ARIES: PageLSN Checks During Redo and Undo CLR Ordering',
         'Determine which WAL records must be redone or undone given dirty-page table recLSNs, pageLSNs, and transaction commit records.')],
    'hyperloglog': [
        ('harmonic-mean-registers', 'HyperLogLog：前导零桶更新与调和平均基数估计', 'HyperLogLog: Leading-Zero Registers and Harmonic Mean Estimation',
         'Update m register maxima from hashed bitstrings and compute the raw harmonic-mean cardinality estimate.')],
    'ssa': [
        ('phi-dominance-frontier', 'SSA：控制流汇合点的 Phi 节点插入与版本重命名', 'SSA: Placing Phi Functions at Control-Flow Join Points',
         'Assign versioned variable names across an if-else diamond CFG and emit exact phi operands at the merge block.')],
    'llvm': [
        ('dead-code-dce-worklist', 'LLVM：基于 Def-Use 链的死代码消除迭代', 'LLVM: Iterative Dead Code Elimination via Def-Use Chains',
         'Prune side-effect-free instructions with zero live uses iteratively until reaching a fixed point.')],
    'tls13': [
        ('rtt-handshake-transcript', 'TLS 1.3：1-RTT 握手消息流与握手摘要绑定', 'TLS 1.3: Single-RTT Key Share Exchange and Transcript Hashing',
         'Count handshake round trips across TLS 1.2 vs TLS 1.3 full and 0-RTT resumptions and detect replay-sensitive requests.')],
    'gfs': [
        ('chunk-lease-pipeline', 'GFS：64MB 分块租约、数据流流水线与控制流解耦', 'GFS: Separating Primary Lease Control From Replica Data Pipelining',
         'Calculate total transfer latency when pushing chunk bytes serially through a replica chain versus star broadcast from the client.')],
    'json': [
        ('canonical-number-escaping', 'JSON：RFC 8259 严格语法边界与确定性规范化', 'JSON: Strict Grammar Boundaries and Canonical Key Ordering',
         'Validate edge-case tokens (leading zeros, NaN/Infinity, control chars) and produce canonical deterministic JSON serialization.')],
    'jupyter': [
        ('execution-count-repro', 'Jupyter：乱序执行计数导致的隐式状态依赖分析', 'Jupyter: Out-of-Order Cell Execution and Hidden State Drift',
         'Detect cells whose execution_count order invalidates top-to-bottom reproducibility by tracking variable definitions and reads.')],
}

DAILY_CLASSIC_QUOTA = 1


def classic_identity(article):
    url = urlsplit(article.get('url', ''))
    path = re.sub(r'v\d+$', '', url.path.rstrip('/').removesuffix('.pdf'))
    if url.hostname in {'arxiv.org', 'www.arxiv.org', 'export.arxiv.org'}:
        return 'arxiv:' + path.replace('/pdf/', '').replace('/abs/', '')
    if url.hostname:
        return url.hostname.lower() + path
    return article.get('classic_key') or article.get('source_id') or article.get('id', '')


def focus_key(article):
    return article.get('focus_id') or 'overview'


def eligible_classic(article, history):
    previous = [item for item in history if item.get('section', 'classic') == 'classic'
                and classic_identity(item) == classic_identity(article)]
    if any(focus_key(item) == focus_key(article) for item in previous):
        return False
    if previous and (not article.get('focus_id') or not article.get('coverage_difference')):
        return False
    return True


def classic_runway_summary(catalog, history):
    """Return total, published, and unused eligible classic slots plus days of runway."""
    classic_history = [item for item in history if item.get('section', 'classic') == 'classic']
    published_pairs = {(classic_identity(item), focus_key(item)) for item in classic_history}
    total_slots = 0
    unused_slots = 0
    for identifier, _title, _year, url, _subject, _topic in catalog:
        identity = classic_identity({'id': identifier, 'classic_key': identifier, 'url': url})
        focuses = ['overview'] + [focus_id for focus_id, *_ in REVISIT_FOCUSES.get(identifier, [])]
        total_slots += len(focuses)
        for focus_id in focuses:
            if (identity, focus_id) not in published_pairs:
                unused_slots += 1
    return {
        'base_classics': len(catalog),
        'total_slots': total_slots,
        'published_classics': len(classic_history),
        'unused_slots': unused_slots,
        'runway_days': round(unused_slots / DAILY_CLASSIC_QUOTA, 1),
    }


def classic_candidates_from_catalog(catalog, history, offset, limit, excluded_ids=(), excluded_topics=()):
    if limit <= 0 or not catalog:
        return []
    offset %= len(catalog)
    rotated = catalog[offset:] + catalog[:offset]
    candidates = []
    for identifier, title, year, url, subject, topic in rotated:
        overview = {'id': identifier, 'classic_key': identifier, 'focus_id': 'overview', 'title': title,
                    'year': year, 'source': 'Original reference', 'url': url, 'evidence': subject, 'topic': topic}
        candidates.append(overview)
    variants = []
    for item in candidates:
        previous = [old for old in history if old.get('section', 'classic') == 'classic'
                    and classic_identity(old) == classic_identity(item)]
        if not previous:
            continue
        for identifier, chinese, english, objective in REVISIT_FOCUSES.get(item['classic_key'], []):
            variants.append({**item, 'id': item['classic_key'] + '--' + identifier, 'focus_id': identifier,
                'title': english, 'focus_title': chinese, 'focus_title_en': english, 'evidence': objective,
                'coverage_difference': objective,
                'previous_coverage': [{'title': old.get('title_en', old.get('title', '')),
                    'focus_id': focus_key(old), 'mechanism': old.get('mechanism_en', old.get('mechanism', ''))[:1200]}
                    for old in previous[-4:]]})
    selected = []
    topics = set(excluded_topics)
    for item in [*candidates, *variants]:
        if item['id'] in excluded_ids or classic_identity(item) in topics or not eligible_classic(item, history):
            continue
        selected.append(item)
        topics.add(classic_identity(item))
        if len(selected) >= limit:
            break
    return selected


def validate_classic_coverage(article, history):
    if article.get('section') != 'classic':
        return
    if not eligible_classic(article, history):
        raise ValueError('classic coverage already published; choose an unused topic or an explicit new focus')
    current = re.sub(r'\W+', '', ' '.join(article.get(field, '') for field in
                      ('background_en', 'mechanism_en', 'walkthrough_en', 'background', 'mechanism', 'walkthrough'))).lower()
    for old in history:
        if old.get('section') != 'classic' or classic_identity(old) != classic_identity(article):
            continue
        previous = re.sub(r'\W+', '', ' '.join(old.get(field, '') for field in
                          ('background_en', 'mechanism_en', 'walkthrough_en', 'background', 'mechanism', 'walkthrough'))).lower()
        if len(current) > 150 and len(previous) > 150 and SequenceMatcher(None, current, previous, autojunk=False).ratio() >= .85:
            raise ValueError('classic revisit repeats the previous explanation despite its new focus label')
