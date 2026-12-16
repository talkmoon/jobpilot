export class UserFacingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserFacingError';
  }
}

export class NeedsAttentionError extends Error {
  constructor(message, { kind = 'attention' } = {}) {
    super(message);
    this.name = 'NeedsAttentionError';
    this.kind = kind;
  }
}

export class NeedsLoginError extends NeedsAttentionError {
  constructor(message) {
    super(message, { kind: 'login' });
    this.name = 'NeedsLoginError';
  }
}

export class TaskCancelledError extends Error {
  constructor() {
    super('任务已取消');
    this.name = 'TaskCancelledError';
  }
}
