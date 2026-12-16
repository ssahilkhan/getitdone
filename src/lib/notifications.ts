// Browser Notification Permission and Management

// Check if browser notifications are supported
export const isNotificationSupported = (): boolean => {
  return typeof window !== "undefined" && "Notification" in window;
};

// Request permission for notifications
export const requestNotificationPermission = async (): Promise<NotificationPermission> => {
  if (!isNotificationSupported()) {
    return "denied";
  }
  const permission = await Notification.requestPermission();
  return permission;
};

// Check current permission status
export const getNotificationPermissionStatus = (): NotificationPermission => {
  if (!isNotificationSupported()) {
    return "default";
  }
  return Notification.permission;
};

// Show a notification
export const showNotification = (
  title: string,
  options: NotificationOptions = {}
): Notification | null => {
  if (!isNotificationSupported() || Notification.permission !== "granted") {
    return null;
  }
  return new Notification(title, options);
};

// Check if we have permission to show notifications
export const canShowNotifications = (): boolean => {
  if (!isNotificationSupported()) {
    return false;
  }
  return Notification.permission === "granted";
};