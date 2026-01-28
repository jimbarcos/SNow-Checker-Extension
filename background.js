// Background service worker for the extension
chrome.runtime.onInstalled.addListener(() => {
    console.log('ServiceNow Document Template Checker extension installed');
});

// Handle any background tasks if needed
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // Can be used for future background processing
    return true;
});
