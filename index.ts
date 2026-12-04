import 'dotenv/config'
import * as ff from '@google-cloud/functions-framework';
import axios from "axios";
import { MeteoblueBaseResponse, MeteoblueCurrentSlice } from './types';

export const getConfig = () => {
    return {
        endpoints: {
            BASIC_1H_ENDPOINT: process.env.METEOBLUE_BASIC_API as string,
            CLOUD_1H_ENDPOINT: process.env.METEOBLUE_CLOUD_API as string,
            CURRENT_ENDPOINT: process.env.METEOBLUE_CURRENT_API as string,
            BASIC_CACHE_ENDPOINT: process.env.BASIC_CACHE_ENDPOINT as string,
            CLOUD_CACHE_ENDPOINT: process.env.CLOUD_CACHE_ENDPOINT as string,
            CURRENT_CACHE_ENDPOINT: process.env.CURRENT_CACHE_ENDPOINT as string
        },
        tokens: {
            AUTH_TOKEN: process.env.AUTH_TOKEN as string,
            REDIS_CACHE_TOKEN: process.env.REDIS_CACHE_TOKEN as string
        }
    };
};

const { 
    BASIC_1H_ENDPOINT, 
    CLOUD_1H_ENDPOINT, 
    BASIC_CACHE_ENDPOINT, 
    CLOUD_CACHE_ENDPOINT, 
    CURRENT_ENDPOINT, 
    CURRENT_CACHE_ENDPOINT
} = getConfig().endpoints;

const { AUTH_TOKEN, REDIS_CACHE_TOKEN } = getConfig().tokens;

export async function fetchMeteoblueData<T>(endpoint: string): Promise<T> {
    console.info("Inside of fetchMetoblueData()");
    const apiKey = process.env.METEOBLUE_API_KEY;
    const lat = process.env.LAT;
    const lon = process.env.LON;
    const asl = process.env.ASL;
    const tz = process.env.TZ;
    const name = process.env.NAME;
    const format = process.env.FORMAT;
    const historyDays = process.env.HISTORY_DAYS || 1
    const forecastDays = process.env.FORECAST_DAYS || 1;

    try {
        console.info("About to call the meteoBlue endpoint");
        const response = await axios.get(endpoint, {
            params: {
                lat, 
                lon, 
                apikey: apiKey, 
                format, 
                asl, 
                tz, 
                name, 
                history_days: historyDays, 
                forecast_days: forecastDays
            }
        })
        let data = response.data;
        console.info("successful!, response: ", data);
        // return response.data;
        return data;
    } catch (error) {
        console.info("an error occurred!!!", error);

        throw error;
    }
}

export async function cacheResult(endpoint: string, cache_endpoint: string, params: string, data: MeteoblueBaseResponse | MeteoblueCurrentSlice) {
    console.info("Inside of cacheResult()");
    try {
        const payload = { endpoint: endpoint, params: params, data: data }
        console.info("payload: ", payload);
        let response = await axios.post(
            cache_endpoint, 
            payload,
            {
                headers: {
                    'Authorization': `Bearer ${REDIS_CACHE_TOKEN}`
                }
            }
        );
        console.info("response: ", response);
    } catch (error) {
        console.info("error caching!");
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`Cache upload error: ${message}`)
    }
}


export async function processStats(cloudEndpoint: string, cacheEndpoint: string, mode: string = "current") {
    let data = await fetchMeteoblueData<MeteoblueBaseResponse>(cloudEndpoint);

    let result: MeteoblueBaseResponse | MeteoblueCurrentSlice = data;

    if (mode == 'current' && cloudEndpoint !== CURRENT_ENDPOINT) {
        result = extractCurrent(result);
    }
    await cacheResult(cloudEndpoint, cacheEndpoint, mode, result);
    return result;
}



// get nearest hour in the future
export function extractCurrent(data: MeteoblueBaseResponse): MeteoblueCurrentSlice {
    const now = new Date();
    const times = data.data_1h.time;

    let targetIndex = times.findIndex(t => new Date(t).getTime() >= now.getTime());

    if (targetIndex === -1) {
        targetIndex = times.length - 1; 
    }

    const currentStats: MeteoblueCurrentSlice = {
        time: times[targetIndex],
        units: data.units
    };

    // do a zip
    for (const [key, values] of Object.entries(data.data_1h)) {
        if (Array.isArray(values) && values.length > targetIndex) {
            currentStats[key] = values[targetIndex];
        }
    }
    return currentStats;
}

export async function weatherStatsHandler (req: ff.Request, res: ff.Response)  {
    // require auth headers
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
        return res.status(401).json({error: "Unauthorized: Missing Bearer Token"});
    }

    const token = authHeader.split(' ')[1];

    if (token !== AUTH_TOKEN as string) {
        return res.status(401).json({error: "Unauthorized: Invalid Token"});
    }

    const mode = (req.query?.mode || 'current') as string;
    const path = req.path;

    
    if (path == "/") {
        return res.status(200).send("🐈‍⬛"); 
    } else if (path == "/basic-stats") {
        const data = await processStats(CURRENT_ENDPOINT, CURRENT_CACHE_ENDPOINT, mode);
        return res.json({data});
    } else if (path == "/forecasted-basic-stats") {
        const data = await processStats(BASIC_1H_ENDPOINT, BASIC_CACHE_ENDPOINT, mode);
        return res.json({data});
    } else if (path == "/forecasted-cloud-stats") {
        const data = await processStats(CLOUD_1H_ENDPOINT, CLOUD_CACHE_ENDPOINT, mode);
        return res.json({data});
    } else {
        return res.status(400).send("Oopsies.");
    }
}

ff.http("weather-stats", weatherStatsHandler);
