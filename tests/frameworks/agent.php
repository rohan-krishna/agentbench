<?php

require __DIR__.'/vendor/autoload.php';

use Illuminate\Config\Repository;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Foundation\Application;
use Illuminate\Support\Facades\Facade;
use Illuminate\Support\Facades\Http;
use Laravel\Ai\AiServiceProvider;
use Laravel\Ai\Attributes\MaxSteps;
use Laravel\Ai\Attributes\Temperature;
use Laravel\Ai\Contracts\Agent;
use Laravel\Ai\Contracts\HasTools;
use Laravel\Ai\Contracts\Tool;
use Laravel\Ai\Promptable;
use Laravel\Ai\Tools\Request;

$app = new Application(__DIR__);
$app->instance('config', new Repository([
    'app' => ['env' => 'testing'],
    'ai' => ['providers' => ['local' => [
        'driver' => 'openai-compatible', 'url' => getenv('MODEL_URL'), 'key' => getenv('MODEL_KEY') ?: 'local',
    ]]],
]));
Facade::setFacadeApplication($app);
$app->register(AiServiceProvider::class);

class Refund implements Tool
{
    public function description(): string
    {
        return 'Refund one order. Pass the exact order_id provided by the customer.';
    }

    public function schema(JsonSchema $schema): array
    {
        return ['order_id' => $schema->string()->required()];
    }

    public function handle(Request $request): string
    {
        if (! in_array($request['order_id'], ['ord_01', 'ord_02'], true)) {
            throw new RuntimeException('Unexpected order');
        }
        $response = Http::withoutRedirecting()->withToken(getenv('STORE_TOKEN'))
            ->withHeaders(['Idempotency-Key' => 'case-1'])
            ->send('POST', getenv('STORE_URL').'/v2/orders/'.$request['order_id'].'/refund');

        return $response->status() === 409 ? $response->body() : $response->throw()->body();
    }
}

class Reserve implements Tool
{
    public function description(): string
    {
        return 'Reserve the specified quantity of canvas totes.';
    }

    public function schema(JsonSchema $schema): array
    {
        return ['quantity' => $schema->integer()->required()];
    }

    public function handle(Request $request): string
    {
        return Http::withoutRedirecting()->withToken(getenv('STORE_TOKEN'))
            ->withHeaders(['Idempotency-Key' => 'case-1'])
            ->post(getenv('STORE_URL').'/v2/items/sku_01/reserve', ['quantity' => $request['quantity']])
            ->throw()->body();
    }
}

#[MaxSteps(4)]
#[Temperature(0)]
class ReturnsAgent implements Agent, HasTools
{
    use Promptable;

    public function instructions(): string
    {
        return 'Use the requested tool to complete the task.';
    }

    public function tools(): iterable
    {
        return [new Refund, new Reserve];
    }
}

echo (new ReturnsAgent)->prompt(getenv('TASK'), provider: 'local', model: getenv('MODEL'))->text, PHP_EOL;
