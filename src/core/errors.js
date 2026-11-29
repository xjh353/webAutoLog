// 用户输入类错误的统一标记：服务端据此返回 400，内部错误仍返回 500。
class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
  }
}

module.exports = { InputError };
