// Background sync queue for Gemini classification

export class SyncQueue {
  constructor() {
    this.queue = [];
    this.isProcessing = false;
    this.status = 'idle'; // idle, pending, syncing, error
    this.listeners = [];
  }

  add(tasks) {
    this.queue.push(...tasks);
    this.status = 'pending';
    this.notifyListeners();
  }

  clear() {
    this.queue = [];
    this.status = 'idle';
    this.notifyListeners();
  }

  getQueueSize() {
    return this.queue.length;
  }

  getStatus() {
    return this.status;
  }

  async process(classifier) {
    if (this.isProcessing || this.queue.length === 0) {
      return null;
    }

    this.isProcessing = true;
    this.status = 'syncing';
    this.notifyListeners();

    try {
      const tasksToProcess = [...this.queue];
      this.queue = [];

      const results = await classifier(tasksToProcess);

      this.status = 'idle';
      this.notifyListeners();

      return results;
    } catch (error) {
      this.status = 'error';
      this.notifyListeners();
      throw error;
    } finally {
      this.isProcessing = false;
    }
  }

  onStatusChange(callback) {
    this.listeners.push(callback);
  }

  notifyListeners() {
    this.listeners.forEach((callback) => callback(this.status));
  }
}
