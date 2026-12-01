#ifndef ELECTRON_SHELL_BROWSER_MAC_APP_SHIM_HOST_H_
#define ELECTRON_SHELL_BROWSER_MAC_APP_SHIM_HOST_H_

#include <string>

namespace electron::api {
class View;
}

namespace electron {
// Main-process-only prototype API. No renderer receives a transport endpoint.
bool ConnectAppShim(const std::string& endpoint, const std::string& bundle_id);
bool CreateAppShimKey(const std::string& file);
bool PrepareVerifiedAppShim(const std::string& endpoint, const std::string& id,
                            const std::string& file, const std::string& proof);
void RevokeAppShimKey(const std::string& file);
bool ValidateAppShimLaunch(const std::string& id, const std::string& channel,
                           const std::string& proof, const std::string& file);
bool ConnectVerifiedAppShim(const std::string& endpoint, const std::string& bundle_id,
                            const std::string& file, const std::string& proof);
bool AttachAppShimView(const std::string& bundle_id,
                       api::View* view,
                       const std::string& title);
void ListenAppShimLaunches(const std::string& notification);
void FocusAppShim(const std::string& bundle_id);
void CloseAppShim(const std::string& bundle_id);
}  // namespace electron
#endif
