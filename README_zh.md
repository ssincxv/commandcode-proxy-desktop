# CommandCode Proxy Desktop

桌面版使用、构建与授权说明见 [README.md](README.md)。

保留的上游中文文档见 [docs/upstream/README_zh.md](docs/upstream/README_zh.md)。
## 遥测

桌面代理不会发送设备指纹或会话生命周期遥测请求。代理仍会发送用户主动发起的模型生成、模型目录和账户权限查询请求，这些请求属于正常功能所需的上游请求。

可运行 npm test 中的遥测属性测试验证请求路径和追踪头。桌面版安装后重启代理才会使用新版本代码。

