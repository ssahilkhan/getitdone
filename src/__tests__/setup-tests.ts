// Test setup file for encryption engine tests
// Mock IndexedDB and localStorage for the test environment

// Mock localStorage
beforeAll(() => {
  const storage = {};
  const mockStorage = {
    getItem: (key) => storage[key] || null,
    setItem: (key, value) => { storage[key] = value.toString(); },
    removeItem: (key) => { delete storage[key]; },
    clear: () => { Object.keys(storage).forEach((key) => delete storage[key]); },
  };
  window.localStorage = mockStorage;
});

// Mock IndexedDB for crypto-service tests
// In a real implementation, this would be a full IndexedDB mock
// For now, we just use localStorage-backed state

afterEach(() => {
  // Clear all storage between tests
  window.localStorage.clear();
});