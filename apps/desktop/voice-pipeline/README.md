# 边录边转写与语音要点

本地插件接在本人唤醒后，复用录音模块的 PCM，不打开第二个麦克风，不改写唤醒词和声纹算法。

## 当前流程

1. 打开应用后自动监听已设置的唤醒词。唤醒和声纹通过，或在首页双击空格键（350 ms 内）/长按空格键 0.6 秒后，开始录音并持续上传 16 kHz 单声道 PCM。键盘主动录音无需声纹；录音中再次双击空格结束并进入尾段转写与总结，长按只负责开始。输入字段、按钮、设置和非首页不触发，按键重复、失焦和处理中不会重复启动。所有唤醒设置与使用方法收拢右上角齿轮。
2. Silero 在本机标出有声区间，边缘保留约 120 毫秒；中间和末尾的长静音不送 ASR。Smart Turn 默认在约 0.6 秒停顿后判断这一小段是否说完；判断完成只触发转写，不结束收音。长时间连续讲话也会按有限大小拆批。
3. DeepSeek `/v1/tools/asr` 是音频批量请求，不是原生流式接口。只顺序上传裁剪后的新增语音，每批不重复发送；认证 SSE `/tide-voice/events` 在识别后追加文字。不因停顿或整轮时长而结束收音。较长的收音只保留固定大小的原始音频缓冲，以及待转写语音和已转写文字。
4. 用户手动结束时释放麦克风，排空最后的 PCM，补传最后一批待转写语音；有完整文字才调用一次当前默认 LLM，生成标题及 1–8 条关键词要点。只整理，不执行或扩写口述内容。
5. 页面为纯白。转写原文在居中内容列顶部持续更新，总结显示在其下；不显示音频播放器、保存、丢弃、继续监听按钮，不生成 PowerPoint 文件。总结完成后自动回到唤醒监听。
- 转写某批失败时显示错误并保留已识别文字，录音仍可继续；手动结束时不拿不完整的原文生成要点。总结失败同样保留原文。

## 数据与权限

- 声纹注册、唤醒、Silero 与 Smart Turn 均在本机运行。
- 唤醒后音频分段发送给 DeepSeek ASR；完整转写文字发送给当前 LLM。
- LLM 完整请求、输出流与结果使用标准 Harness Session 日志保存；此管线不写音频文件。
- 返回工作台、退出页面或取消会终止待处理工作。SSE 断开会取消相应录音；只有当前本地 Host 的已认证 owner 可访问。

## 集成与接口

实际桌面启动器当前使用 `/Users/bytedance/.dsh`；其 `profiles/desktop/cordis.patch.yml` 已启用本插件。旧 `apps/desktop/.desktop-dev/tide-home` profile 同步配置以免切换后失效。发行默认不变。Python 与模型路径、语义检测停顿阈值、单批 ASR 时长上限均为 profile 配置；旧的整轮时长、片段最短时长、累计刷新间隔和自动结束参数不再使用。

- `/ready`：准备本地模型。
- `/start`：创建这一轮录音。
- `/audio`：有界 PCM 上传，不等待云端转写，并返回最新转写快照。
- `/events`：POST 认证 SSE，独立持续推送转写修订。
- `/finish`：排空 ASR 后调用一次 LLM。
- `/cancel`：取消录音、SSE 与相关请求。

前端使用 `tide:recording-start/audio/stop/discard`；`tide:finish-recording` 请求既有录音 owner 结束，`tide:processing-complete` 恢复唤醒监听。

## 验证

`tests/tide-outline.node.test.mjs` 覆盖安全文本、PCM 尾段排空、过期结束结果、取消、增量转写、长静音裁剪、录音中显示文字、SSE 分包与真实 Session 日志。唤醒 UI 测试覆盖自动三次录入及取消，同时验证不存在回放或下载控件。

`verify-local.mjs` 使用实际 desktop profile、认证 SSE/HTTP、真实本地模型、DeepSeek ASR 与一次 LLM，断言结束前已经收到真实文字。使用仓库中文测试 WAV，不是本人麦克风体验。可在仓库根目录用符合仓库要求的 Node，设置 `DSH_HOME=/Users/bytedance/.dsh` 后运行 `node apps/desktop/voice-pipeline/verify-local.mjs`；会发送多个 ASR 请求及一个总结请求。

模型来源、SHA-256 与许可在 `resources/voice-models/semantic-turn/sources.json` 及同目录许可文件。Python transformers 独立安装于 `voice-pipeline/python-deps`；正式打包仍需应用自带 Python，目前仅完成本机开发集成。
