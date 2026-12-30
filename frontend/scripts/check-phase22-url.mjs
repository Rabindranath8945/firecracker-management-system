import {validInternalApi} from "../libs/offline/v2/internal-config.ts";
const api=process.env.ONEHUB_INTERNAL_API_URL;
if(!validInternalApi(api,api)){
 console.error("Set ONEHUB_INTERNAL_API_URL to your verified HTTPS backend URL ending exactly /api/v1, without a trailing slash.");
 process.exit(1);
}
console.log("Internal APK endpoint syntax accepted. Confirm deployment uses the intended ERP database and current backend. No database connection made.");
